// The page's half of the agent: it owns the IPC and the worker, and it is what the
// UI talks to.
//
// Why the page sits in the middle at all: the worker holds the SDK loop, but a
// Worker cannot reach Tauri's IPC (`@tauri-apps/api` reads `window`). So the page
// relays — the loop asks for a model call, the page starts it in Rust, and Rust's
// frames go back to the loop. See `runtime/protocol.ts`.
//
// Slice 1 allows one task at a time. That is not a limitation to work around: a
// second concurrent task would be a second set of writes to the same graph, which
// is exactly what the approval and undo design (Phase 2) has to reason about
// first.

import type { AgentIpc, AccountUsage, Unlisten } from "./ipc";
import type { StoredHistory } from "./history";
import { tauriIpc } from "./ipc";
import { backend } from "../backend";
import type { AgentDelta, FeatureState, ModelCall, StreamEnd } from "./runtime/protocol";
import type {
  ApprovalRequest,
  FromWorker,
  RuntimeEvent,
  ToWorker,
  ToolResult,
  WireAttachment,
} from "./runtime/relay";
import type { ModelChoice } from "./models";
import type { Attachment } from "./conversations";
import {
  AGENT_DEFAULT_MODE,
  AGENT_DEFAULT_MODEL,
  AGENT_ENABLED_KEY,
  AGENT_MODE_KEY,
  AGENT_MODEL_KEY,
  toAgentMode,
  type AgentMode,
} from "./settings";
import { publishAgentState } from "./state";
import { takesRun } from "./tools";
import { dbg } from "../debug";

/** What the UI hears while a task runs. Every callback is optional. */
export interface TaskHandlers {
  onEvent?: (event: RuntimeEvent) => void;
  /** A write is waiting for the user's decision. The panel renders a card and answers
   *  with `task.decideApproval`. Without this handler the write is **denied**: the loop
   *  is blocked on the answer, and silence is not consent. */
  onApproval?: (request: ApprovalRequest) => void;
  /** The task opened a git run (`run.begin`), or could not. `null` means this graph has
   *  no runs — not a git work tree, or git refused — so there is nothing to revert. */
  onRun?: (run: string | null) => void;
  onDone?: (result: { status: string; outputText: string; usage: unknown }) => void;
  /** A compaction finished. An empty summary means there was nothing to compact. */
  onCompacted?: (summary: string) => void;
  onFailed?: (message: string) => void;
}

/** What one message brings, beyond its text. */
export interface SendOptions {
  mode: AgentMode;
  /** The model to use from now on. Omitted means "keep the conversation's". */
  model?: string;
  /** The conversation's display attachments; the host narrows them for the worker. */
  attachments?: readonly Attachment[];
}

/** A running task. */
export interface Task {
  /** The conversation it belongs to, which is what the worker routes by. */
  conversationId: string;
  /** Resolves when the task ends, however it ends. */
  done: Promise<void>;
  cancel: () => Promise<void>;
  /** The user's answer to an approval the loop is waiting on. A write the panel has
   *  already decided (or that a cancel denied) is ignored rather than answered twice. */
  decideApproval: (toolCallId: string, approved: boolean, reason?: string) => void;
}


/** A task's live bookkeeping: which conversation it is for, which model it runs on,
 *  which model call the loop is waiting on, which Rust stream is feeding it, which
 *  writes the user is being asked about, and the git run its writes belong to. */
interface ActiveTask {
  conversationId: string;
  /** The model this task runs on, for `agent:<model>` attribution. */
  model: string;
  callId: string | null;
  /** `null` until `agent_model_start` answers: frames that arrive in that window
   *  belong to this call, because only one call is ever in flight. */
  streamId: string | null;
  /** Writes the loop is blocked on, by tool call id. A task that ends or is cancelled
   *  must answer every one of them, or the SDK waits for a decision forever. */
  approvals: Set<string>;
  /** The git run this task's writes are committed to, opened on the first write. */
  run: string | null;
  /** Set once `run.begin` has failed: this graph has no runs, so the writes go through
   *  unrun and there is nothing to revert. Never retried — one refusal is the answer. */
  runUnavailable: boolean;
  handlers: TaskHandlers;
  settle: () => void;
}

/** An attachment as the port carries it: the display copy keeps more (an id, a size)
 *  than the run needs, and the worker should not be sent fields nothing reads. */
function toWireAttachment(attachment: Attachment): WireAttachment {
  return {
    name: attachment.name,
    kind: attachment.kind,
    mediaType: attachment.mediaType,
    data: attachment.data,
  };
}

/** Why a run could not start.
 *
 *  Stable and enumerable so the UI can localize a *reason* instead of showing
 *  prose (docs/contracts/localization.md — Tine's own text belongs in the
 *  catalog). `message` is for logs and the console, never for a label. */
export type AgentUnavailableReason = "disabled" | "no-key" | "busy";

/** Thrown when a task cannot start. Slice 2 maps the reason to a catalog message when
 *  it renders the panel. */
export class AgentUnavailable extends Error {
  constructor(
    readonly reason: AgentUnavailableReason,
    message: string,
  ) {
    super(message);
    this.name = "AgentUnavailable";
  }
}

/** The window's one host.
 *
 *  A host owns the IPC event listeners and the worker, so a second one would fight
 *  the first for the same events. Every view in a window shares this, and closing a
 *  view never disposes it: only `dispose()` (nothing in the app yet) tears it down. */
let shared: AgentHost | undefined;

export function sharedAgentHost(): AgentHost {
  shared ??= new AgentHost();
  return shared;
}

export class AgentHost {
  private worker: Worker | null = null;
  private workerReady: Promise<void> | null = null;
  private listeners: Unlisten[] = [];
  private cached: FeatureState | null = null;
  private active: ActiveTask | null = null;

  constructor(private readonly ipc: AgentIpc = tauriIpc()) {}

  /** The feature state, read once: it is a settings read, and a run never changes it. */
  async featureState(): Promise<FeatureState> {
    this.cached ??= publishAgentState(await this.ipc.featureState());
    return this.cached;
  }

  /**
   * Store the OpenRouter key.
   *
   * Rust validates it, stores it in the vault (or the owner-only file where no
   * vault exists) and answers with the new state — which carries a mask, never the
   * key. The cache is replaced, so the next `featureState()` reflects the change.
   */
  async setKey(key: string): Promise<FeatureState> {
    this.cached = publishAgentState(await this.ipc.setSecret(key));
    return this.cached;
  }

  /** Forget the stored key, and answer with the new state. */
  async clearKey(): Promise<FeatureState> {
    this.cached = publishAgentState(await this.ipc.clearSecret());
    return this.cached;
  }

  /**
   * Turn the feature on or off.
   *
   * The flag is a Rust-read device setting, so it is written through the generic
   * settings command and then re-read: the state the UI renders is the one Rust
   * will act on, not a local guess.
   */
  async setEnabled(enabled: boolean): Promise<FeatureState> {
    await this.ipc.setAppBool(AGENT_ENABLED_KEY, enabled);
    this.cached = publishAgentState(await this.ipc.featureState());
    return this.cached;
  }

  /** Choose the model a run uses. */
  async setModel(model: string): Promise<FeatureState> {
    await this.ipc.setAppString(AGENT_MODEL_KEY, model.trim() || AGENT_DEFAULT_MODEL);
    this.cached = publishAgentState(await this.ipc.featureState());
    return this.cached;
  }

  /** Remember the mode new conversations start in. */
  async setMode(mode: AgentMode): Promise<void> {
    await this.ipc.setAppString(AGENT_MODE_KEY, mode);
  }

  /** The mode new conversations start in, from the device settings. A settings read
   *  that fails is not worth failing the panel over: Act is the documented default. */
  async mode(): Promise<AgentMode> {
    try {
      return toAgentMode(await this.ipc.getAppString(AGENT_MODE_KEY, AGENT_DEFAULT_MODE));
    } catch {
      return AGENT_DEFAULT_MODE;
    }
  }

  /**
   * The OpenRouter model list, for the picker and the context meter.
   *
   * Read through Rust so the webview never calls the provider itself (ADR 0081), and
   * usable before a key is saved: the catalogue endpoint is public.
   */
  async modelsCatalog(): Promise<ModelChoice[]> {
    return this.ipc.modelsCatalog();
  }

  /**
   * What the key and the account have spent, asked of OpenRouter through Rust.
   *
   * A read of the provider's own accounting, not Tine's tally: the meter's cost is
   * what this window's calls cost, and this is what the account has spent altogether
   * (including anything else the same key was used for). No graph and no run, so it is
   * callable whenever the user asks.
   */
  async accountUsage(): Promise<AccountUsage> {
    return this.ipc.accountUsage();
  }

  /** The durable conversation history, for the panel to hydrate from. */
  async loadHistory(): Promise<StoredHistory> {
    return this.ipc.historyLoad();
  }

  /** Write the conversation history back, whole. Debounced by `history.ts`. */
  async saveHistory(document: StoredHistory): Promise<unknown> {
    return this.ipc.historySave(document);
  }

  /**
   * Send one user message on a conversation.
   *
   * Rejects with a plain reason when the feature cannot run — the UI shows this
   * text, so it says what to do rather than what went wrong internally.
   *
   * Nothing agent-related is imported until this method is called with the feature
   * on: `ensureWorker` is the only path to the SDK, and it is behind both gates.
   */
  async sendMessage(
    conversationId: string,
    input: string,
    options: SendOptions,
    handlers: TaskHandlers = {},
  ): Promise<Task> {
    const state = await this.requireRunnable();
    const worker = await this.ensureWorker();
    // The model the run uses — the panel's choice when it made one, else Rust's
    // configured default; Rust re-validates whatever arrives. It is also the
    // `agent:<model>` a write is stamped with.
    const model = options.model?.trim() || state.model;
    const task = this.beginTask(conversationId, model, handlers);
    worker.postMessage({
      kind: "run",
      conversationId,
      input,
      model,
      mode: options.mode,
      // Absent rather than empty: the common message carries no attachments, and a
      // `[]` on every one of them would be noise in every log line.
      ...(options.attachments?.length
        ? { attachments: options.attachments.map(toWireAttachment) }
        : {}),
    } satisfies ToWorker);
    return task;
  }

  /**
   * Compact a conversation: the worker summarises its transcript and continues from
   * the summary. Same gates and the same one-task-at-a-time rule as a message —
   * compaction is a model call the user pays for, and it must not race a turn.
   */
  async compact(conversationId: string, model: string, handlers: TaskHandlers = {}): Promise<Task> {
    await this.requireRunnable();
    const worker = await this.ensureWorker();
    const task = this.beginTask(conversationId, model, handlers);
    worker.postMessage({ kind: "compact", conversationId, model } satisfies ToWorker);
    return task;
  }

  /** The state that decides whether anything may run, refusing with a reason the UI
   *  shows verbatim (`AgentUnavailable.reason`). */
  private async requireRunnable(): Promise<FeatureState> {
    const state = await this.featureState();
    if (!state.enabled) {
      throw new AgentUnavailable("disabled", "the built-in agent is turned off");
    }
    if (!state.hasKey) {
      throw new AgentUnavailable("no-key", "no OpenRouter key is configured");
    }
    if (this.active) {
      throw new AgentUnavailable("busy", "the agent is already running a task");
    }
    return state;
  }

  /** Register a task as the active one. Callers have already checked `requireRunnable`. */
  private beginTask(conversationId: string, model: string, handlers: TaskHandlers): Task {
    let settle: () => void = () => {};
    const done = new Promise<void>((resolve) => {
      settle = resolve;
    });
    this.active = {
      conversationId,
      model,
      callId: null,
      streamId: null,
      approvals: new Set(),
      run: null,
      runUnavailable: false,
      handlers,
      settle,
    };
    return {
      conversationId,
      done,
      cancel: () => this.cancel(conversationId),
      decideApproval: (toolCallId, approved, reason) =>
        this.decide(conversationId, toolCallId, approved, reason),
    };
  }

  /** Stop the running task and detach from everything. The UI calls this when its
   *  panel closes, so no listener outlives the view that wanted it. */
  async dispose(): Promise<void> {
    if (this.active) await this.cancel(this.active.conversationId);
    for (const unlisten of this.listeners.splice(0)) unlisten();
    this.worker?.terminate();
    this.worker = null;
    this.workerReady = null;
    this.cached = null;
  }

  /** The worker, started on first use. Both Rust listeners are attached *before*
   *  the first model call, so a frame is never emitted into a void. */
  private async ensureWorker(): Promise<Worker> {
    if (this.worker && this.workerReady) {
      await this.workerReady;
      return this.worker;
    }
    const listeners: Unlisten[] = [];
    try {
      listeners.push(
        await this.ipc.onModelDelta((streamId, delta) => this.deliverDelta(streamId, delta)),
      );
      listeners.push(await this.ipc.onModelEnd((streamId, end) => this.deliverEnd(streamId, end)));
    } catch (error) {
      // Half-attached listeners would leak the other one's events into the next
      // attempt, so undo what succeeded before failing the task.
      for (const unlisten of listeners) unlisten();
      throw error;
    }
    this.listeners.push(...listeners);

    const worker = new Worker(new URL("./runtime/worker.ts", import.meta.url), {
      type: "module",
      name: "tine-agent",
    });
    this.worker = worker;
    this.workerReady = new Promise<void>((resolve, reject) => {
      worker.onerror = (event) => {
        // A worker that cannot start (a CSP refusal, a missing chunk) must fail the
        // task rather than leave it waiting for a `ready` that never comes.
        this.worker = null;
        this.workerReady = null;
        reject(new Error(`agent worker failed: ${event.message}`));
      };
      worker.onmessage = (message: MessageEvent<FromWorker>) => {
        if (message.data.kind === "ready") resolve();
        void this.handle(message.data);
      };
    });
    await this.workerReady;
    return worker;
  }

  private async handle(message: FromWorker): Promise<void> {
    if (message.kind === "ready") return;
    const active = this.active;
    // A message for another conversation — a cancelled task, or the turn before it —
    // must not be routed into this one. The conversation outlives the task, which is
    // exactly why it is the routing key.
    if (!active || active.conversationId !== message.conversationId) return;

    if (message.kind === "modelCall") {
      active.callId = message.callId;
      await this.relayModelCall(active, message.callId, message.call);
    } else if (message.kind === "toolCall") {
      await this.relayToolCall(active, message);
    } else if (message.kind === "approvalRequest") {
      this.askApproval(active, message);
    } else if (message.kind === "event") {
      active.handlers.onEvent?.(message.event);
    } else if (message.kind === "done") {
      active.handlers.onDone?.({
        status: message.status,
        outputText: message.outputText,
        usage: message.usage,
      });
      this.finishActive();
    } else if (message.kind === "compacted") {
      active.handlers.onCompacted?.(message.summary);
      this.finishActive();
    } else if (message.kind === "failed") {
      active.handlers.onFailed?.(message.message);
      this.finishActive();
    }
  }

  /**
   * Make one graph read for the loop, and hand the outcome back.
   *
   * The read goes through `backend()`, not the agent's own IPC module: it is a
   * **graph-scoped** call, so it must carry the window's binding generation and be
   * refused once that binding moves (`state::slot_for_context`), exactly like every
   * other read in the app. The model call beside it carries no graph, which is why it
   * lives on the agent's narrower IPC.
   *
   * Ownership: the result is dropped unless this task is still the active one. A read
   * that finishes after a cancel must not be posted into the next run's loop — the
   * worker drops an unknown call id too, so both ends refuse a late answer.
   */
  private async relayToolCall(
    active: ActiveTask,
    message: {
      toolCallId: string;
      verb: string;
      args: unknown;
      mode: string;
      approved?: boolean;
    },
  ): Promise<void> {
    const answer = (result: { ok: boolean; output: string; reason?: string }) => {
      if (this.active !== active) return;
      this.worker?.postMessage({
        kind: "toolResult",
        conversationId: active.conversationId,
        toolCallId: message.toolCallId,
        ok: result.ok,
        output: result.output,
        ...(result.reason === undefined ? {} : { reason: result.reason }),
      } satisfies ToolResult);
    };
    try {
      const read = await backend().agentVerb({
        verb: message.verb,
        args: await this.stamped(active, message),
        mode: message.mode,
        // Rust refuses a write without this, so it must not be dropped on the way — and
        // it is only ever set for a write the SDK has already collected a decision for.
        ...(message.approved === undefined ? {} : { approved: message.approved }),
      });
      answer({ ok: true, output: read.text });
    } catch (error) {
      // Rust refuses with `{reason, message}`: the model reads the sentence, the panel
      // labels the row with the reason. A transport failure has neither, so its own
      // text is shown.
      const refusal = error as { reason?: string; message?: string } | null;
      answer({
        ok: false,
        output: refusal?.message ?? (error instanceof Error ? error.message : String(error)),
        ...(refusal?.reason === undefined ? {} : { reason: refusal.reason }),
      });
    }
  }

  /**
   * Put one write's approval question to the panel, and remember it is outstanding.
   *
   * The loop is blocked on the answer, so there is no "later": either the panel shows a
   * card, or the write is denied now. That is why a missing handler denies instead of
   * waiting — silence is not consent.
   */
  private askApproval(
    active: ActiveTask,
    message: { toolCallId: string; toolName: string; input: unknown },
  ): void {
    active.approvals.add(message.toolCallId);
    if (!active.handlers.onApproval) {
      this.decide(
        active.conversationId,
        message.toolCallId,
        false,
        "No approval prompt is available, so nothing was changed.",
      );
      return;
    }
    active.handlers.onApproval({
      toolCallId: message.toolCallId,
      toolName: message.toolName,
      input: message.input,
    });
  }

  /**
   * Answer one outstanding approval.
   *
   * An id that is not outstanding is ignored rather than forwarded: a cancel (or the end
   * of the task) denies everything first, and a click that arrives after that must not
   * answer a second time.
   */
  private decide(
    conversationId: string,
    toolCallId: string,
    approved: boolean,
    reason?: string,
  ): void {
    const active = this.active;
    if (!active || active.conversationId !== conversationId) return;
    if (!active.approvals.delete(toolCallId)) return;
    this.worker?.postMessage({
      kind: "approvalResult",
      conversationId,
      toolCallId,
      approved,
      ...(reason === undefined ? {} : { reason }),
    } satisfies ToWorker);
  }

  /** Deny every write the task is still waiting on, with one reason. */
  private denyOutstanding(active: ActiveTask, reason: string): void {
    // Snapshot: `decide` removes from the set as it goes.
    for (const toolCallId of [...active.approvals]) {
      this.decide(active.conversationId, toolCallId, false, reason);
    }
  }

  /**
   * The arguments a write is called with: the model's own, plus the task's run and
   * author. A read is passed through untouched — it changes nothing, so there is nothing
   * to stamp.
   *
   * Provenance is not the model's to guess. `author` names the run's commits and, for a
   * block the agent creates, the `tine.author::` line, so the graph itself says who
   * wrote it. The run is what makes the whole task one revertible unit.
   */
  private async stamped(
    active: ActiveTask,
    message: { verb: string; args: unknown; mode: string },
  ): Promise<unknown> {
    if (!takesRun(message.verb)) return message.args;
    const args = { ...((message.args ?? {}) as Record<string, unknown>) };
    args.author = `agent:${active.model}`;
    const run = await this.runFor(active, message.mode);
    if (run) args.run = run;
    return args;
  }

  /**
   * The task's run, opened once and only when a write needs it.
   *
   * A task that only reads must not open one, and a graph that is not a git work tree
   * has none to open — in which case the writes still go through (the guarded save does
   * not need git) and the panel says there is nothing to revert. `null` is that answer;
   * it is reported once, through `onRun`.
   */
  private async runFor(active: ActiveTask, mode: string): Promise<string | null> {
    if (active.run !== null || active.runUnavailable) return active.run;
    try {
      const begun = await backend().agentVerb({
        verb: "run.begin",
        args: {},
        mode,
        // Bookkeeping rather than a change: the user's decision is the write that
        // follows, and the run is only how that write is recorded and undone. Rust
        // requires the flag on every write verb, and the page is what asserts it here.
        approved: true,
      });
      active.run = begun.run ?? null;
      active.runUnavailable = active.run === null;
    } catch (error) {
      // The write still goes through — the guarded save does not need git — so this is
      // not the task's failure. It must not vanish either: it is logged, and the panel is
      // told there is nothing to undo.
      active.runUnavailable = true;
      active.run = null;
      dbg(`agent run begin failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (this.active === active) active.handlers.onRun?.(active.run);
    return active.run;
  }

  /**
   * Close the task's run, so its commits squash into one the user can revert.
   *
   * Not awaited, and its failure is swallowed: the writes have already happened, and a
   * run left unsquashed is still a run `run revert` can undo. Failing the task over the
   * bookkeeping would be the worst of both.
   */
  private endRun(active: ActiveTask): void {
    const run = active.run;
    if (!run) return;
    active.run = null;
    void backend()
      .agentVerb({ verb: "run.end", args: { run }, mode: "act", approved: true })
      .catch((error) => {
        // Reported, not swallowed: the writes have already happened and a run left
        // unsquashed is still one `run revert` can undo, so this must not fail the task —
        // but a failure that vanishes is a failure nobody can diagnose.
        dbg(`agent run end failed: ${error instanceof Error ? error.message : String(error)}`);
      });
  }

  /**
   * Undo a task's run: the agent's commits, page by page, keeping whatever the user has
   * changed since (`run revert`).
   *
   * The click is the consent, so this carries `approved` — the one write the *user*
   * makes through the agent's path. Rejects with the graph's own refusal sentence.
   */
  async revertRun(run: string): Promise<void> {
    await backend().agentVerb({ verb: "run.revert", args: { run }, mode: "act", approved: true });
  }

  /** Start the model call in Rust, then let the frames flow to the loop. */
  private async relayModelCall(
    active: ActiveTask,
    callId: string,
    call: ModelCall,
  ): Promise<void> {
    try {
      active.streamId = await this.ipc.startModelCall(call);
    } catch (error) {
      // Every refusal here is Rust's (the feature is off, no key, no model). The
      // loop must not retry it, and the message is already written for the user.
      this.postEnd(active, callId, {
        ok: false,
        reason: "error",
        error: {
          message: error instanceof Error ? error.message : String(error),
          class: "unknown",
          retryable: false,
        },
      });
    }
  }

  private deliverDelta(streamId: string, delta: AgentDelta): void {
    const active = this.active;
    if (!active || !active.callId) return;
    // Until `agent_model_start` answers, the stream id is unknown and the only call
    // in flight is this one, so a frame cannot be someone else's.
    if (active.streamId !== null && active.streamId !== streamId) return;
    this.worker?.postMessage({
      kind: "modelDelta",
      conversationId: active.conversationId,
      callId: active.callId,
      delta,
    } satisfies ToWorker);
  }

  private deliverEnd(streamId: string, end: StreamEnd): void {
    const active = this.active;
    if (!active || !active.callId) return;
    if (active.streamId !== null && active.streamId !== streamId) return;
    const callId = active.callId;
    active.callId = null;
    active.streamId = null;
    this.postEnd(active, callId, end);
  }

  private postEnd(active: ActiveTask, callId: string, end: StreamEnd): void {
    this.worker?.postMessage({
      kind: "modelEnd",
      conversationId: active.conversationId,
      callId,
      end,
    } satisfies ToWorker);
  }

  private finishActive(): void {
    const active = this.active;
    // Anything still waiting on the user is answered first: a task that ended must not
    // leave the loop's promise hanging on a card nobody is looking at. Then the run is
    // closed, so what the task changed is one revertible unit.
    if (active) {
      this.denyOutstanding(active, "The task ended before this change was approved.");
      this.endRun(active);
    }
    this.active = null;
    active?.settle();
  }

  private async cancel(conversationId: string): Promise<void> {
    const active = this.active;
    if (!active || active.conversationId !== conversationId) return;
    // The loop stops first, so no late frame turns into another model request; then
    // Rust drops the HTTP stream, which is what actually frees the connection.
    this.worker?.postMessage({ kind: "abort", conversationId: active.conversationId } satisfies ToWorker);
    // A write the user was being asked about is denied, not left pending: the worker's
    // own abort answers it too, and this keeps the two ends from disagreeing.
    this.denyOutstanding(active, "The task was stopped before this change was approved.");
    const streamId = active.streamId;
    active.callId = null;
    active.streamId = null;
    if (streamId) {
      await this.ipc.abortModelCall(streamId).catch(() => false);
    }
    this.finishActive();
  }
}

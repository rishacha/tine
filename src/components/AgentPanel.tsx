import {
  For,
  Show,
  createEffect,
  createSignal,
  onCleanup,
  onMount,
  untrack,
  type JSX,
} from "solid-js";
import { t } from "../i18n";
import { dbg } from "../debug";
import { openSettings } from "../ui";
import { windowOf } from "../windowRealm";
import { closeAgentPanel } from "../agent/panel";
import {
  AGENT_DEFAULT_MODE,
  AGENT_DEFAULT_MODEL,
  AgentUnavailable,
  MAX_ATTACHMENTS,
  activeConversation,
  addPending,
  addUsage,
  agentPanelWidth,
  agentState,
  appendBlock,
  appendLiveReasoning,
  appendLiveText,
  approvalNoteId,
  byId,
  commitAgentPanelWidth,
  contextFraction,
  contextLabel,
  conversations,
  costLabel,
  deleteConversation,
  finishTool,
  formatBytes,
  publishAgentState,
  readAttachments,
  refusalLabelId,
  removePending,
  replaceWithSummary,
  resizeAgentPanel,
  selectConversation,
  setBusy,
  setCompacting,
  setLive,
  setMode,
  setModel,
  setRefusal,
  sharedAgentHost,
  startConversation,
  startTool,
  takePending,
  tokenLabel,
  toolLabelId,
  COMPACT_DELTA,
  type AgentBlock,
  type AgentMode,
  type AgentUnavailableReason,
  type ApprovalRequest,
  type AttachmentRefusal,
  type Conversation,
  type FeatureState,
  type ModelChoice,
  type RuntimeEvent,
  type SendOptions,
  type Task,
  type TaskHandlers,
} from "../agent";
import { AgentModelPicker } from "./AgentModelPicker";
import { DialogActions } from "./DialogActions";
import type { AccountUsage } from "../agent";
import { flushHistory, installHistoryOnce, type HistoryPort, type StoredHistory } from "../agent";
import "../styles/agent.css";

/** How much `result.usage` the meter reads. The SDK's `AgentUsage` is larger; only
 *  these three mean anything on screen. */
function usageNumbers(usage: unknown): {
  inputTokens?: number;
  outputTokens?: number;
  cost?: number;
} {
  if (!usage || typeof usage !== "object") return {};
  const value = usage as { inputTokens?: number; outputTokens?: number; totalCost?: number };
  return { inputTokens: value.inputTokens, outputTokens: value.outputTokens, cost: value.totalCost };
}

/**
 * The account's spend, in the parts OpenRouter reported.
 *
 * Absent figures are left out rather than shown as zero: a key with no limit has no
 * limit line, not "$0 of $0". When the provider reported nothing at all, the line says
 * so, because an empty sentence would read as "no spend".
 */
function spendSummary(usage: AccountUsage): string {
  const parts: string[] = [];
  if (usage.totalCredits !== undefined && usage.totalUsage !== undefined) {
    parts.push(
      t("agent-account-total", {
        spent: costLabel(usage.totalUsage),
        total: costLabel(usage.totalCredits),
      }),
    );
  }
  if (usage.limitRemaining !== undefined) {
    parts.push(t("agent-account-remaining", { remaining: costLabel(usage.limitRemaining) }));
  } else if (usage.usage !== undefined) {
    parts.push(t("agent-account-key", { spent: costLabel(usage.usage) }));
  }
  if (usage.isFreeTier) parts.push(t("agent-account-free"));
  return parts.length ? parts.join(" · ") : t("agent-account-none");
}

/** What the panel needs from the agent. `AgentHost` satisfies this structurally; a
 *  test can fake it without a worker, Tauri or a keychain. */
export interface AgentPanelHost {
  featureState(): Promise<FeatureState>;
  /** The mode new conversations start in (a device setting). */
  mode(): Promise<AgentMode>;
  modelsCatalog(): Promise<ModelChoice[]>;
  /** What the key and the account have spent, from OpenRouter. Rejects with a
   *  sentence when there is no key or the provider refuses. */
  accountUsage(): Promise<AccountUsage>;
  /** The durable conversation history. Optional: a host without a store (a test, a
   *  surface that has none) simply has no history to hydrate or keep. */
  loadHistory?(): Promise<StoredHistory>;
  saveHistory?(document: StoredHistory): Promise<unknown>;
  sendMessage(
    conversationId: string,
    input: string,
    options: SendOptions,
    handlers?: TaskHandlers,
  ): Promise<Task>;
  compact(conversationId: string, model: string, handlers?: TaskHandlers): Promise<Task>;
  setMode(mode: AgentMode): Promise<void>;
  /** Undo a task's run, keeping whatever the user changed since. Optional: a host
   *  without the agent's graph path (a test) simply has no Revert button. */
  revertRun?(run: string): Promise<void>;
}

/**
 * The host as a history port, when it has one.
 *
 * A host without a store is not an error: it has no durable history to hydrate, which is
 * what every test host is. The two methods are bound to the host rather than passed as
 * bare functions, so a host that keeps state on itself still works.
 */
function historyPort(host: AgentPanelHost): HistoryPort | null {
  const { loadHistory, saveHistory } = host;
  if (!loadHistory || !saveHistory) return null;
  return {
    load: () => loadHistory.call(host),
    save: (document) => saveHistory.call(host, document),
  };
}

/** Settings → Agent opens where the key and the flag live. */
function openAgentSettings(): void {
  openSettings("agent");
}

/**
 * One line of the transcript.
 *
 * Tool rows are their own shape — a mark, the tool's translated name, and why it
 * failed — because a tool call is an action the user watched happen, not prose. The
 * failure's *reason* (Plan, no graph, the graph's own refusal) is a catalog message;
 * the long sentence the model was handed stays in the model's transcript, where it
 * belongs.
 */
function TranscriptRow(props: { block: AgentBlock }): JSX.Element {
  const outcome = () => props.block.tool?.outcome ?? "running";
  return (
    <Show
      when={props.block.kind === "tool"}
      fallback={
        <div
          class={`agent-block agent-block-${props.block.kind}`}
          data-agent-block={props.block.kind}
        >
          <Show
            when={
              props.block.kind !== "user" &&
              props.block.kind !== "assistant" &&
              props.block.kind !== "note"
            }
          >
            <span class="agent-block-label">
              {props.block.kind === "reasoning"
                ? t("agent-panel-reasoning")
                : props.block.kind === "error"
                  ? t("agent-panel-error")
                  : t("agent-compact-summary")}
            </span>
          </Show>
          <Show when={props.block.files?.length}>
            <div class="agent-block-files">
              <For each={props.block.files}>
                {(file) => (
                  <Show
                    when={file.kind === "image" && file.data}
                    fallback={<span class="agent-file-chip">{file.name}</span>}
                  >
                    <img class="agent-file-thumb" src={file.data} alt={file.name} />
                  </Show>
                )}
              </For>
            </div>
          </Show>
          <Show when={props.block.text}>
            <div class="agent-block-text">{props.block.text}</div>
          </Show>
        </div>
      }
    >
      <div
        class="agent-block agent-block-tool"
        data-agent-block="tool"
        data-agent-tool={outcome()}
      >
        <span class="agent-tool-mark" aria-hidden="true">
          {outcome() === "running" ? "…" : outcome() === "error" ? "✕" : "✓"}
        </span>
        <span class="agent-tool-label">{props.block.text}</span>
        <Show
          when={refusalLabelId(props.block.tool?.reason)}
          fallback={
            <Show when={props.block.tool?.detail}>
              {(detail) => <span class="agent-tool-reason">{detail()}</span>}
            </Show>
          }
        >
          {(reason) => <span class="agent-tool-reason">{t(reason())}</span>}
        </Show>
      </div>
    </Show>
  );
}

/**
 * The approval card: one write, put to the user before it runs.
 *
 * The detail rows are the model's own arguments — the object the verb will be called
 * with — shown as they will be sent. That is deliberate: a *review* surface should show
 * what the change is, not a paraphrase of it, and the values are the user's own notes.
 * Only Tine's words are translated (the title, the note, the buttons); the argument
 * names are the model's interface, like a tool's name.
 *
 * The card is inline, not a modal: it belongs to the conversation it is about, and a
 * modal over a panel the user has closed would be worse than no card at all — an
 * invisible decision the loop is blocked on.
 */
function ApprovalCard(props: {
  request: ApprovalRequest;
  onDecide: (approved: boolean) => void;
}): JSX.Element {
  /** The arguments as rows. The verbs take strings; anything else is shown as JSON. */
  const rows = (): [string, string][] =>
    Object.entries((props.request.input ?? {}) as Record<string, unknown>).map(([key, value]) => [
      key,
      typeof value === "string" ? value : JSON.stringify(value),
    ]);
  return (
    <div
      class="agent-approval"
      data-agent-approval
      data-agent-approval-tool={props.request.toolName}
    >
      <div class="agent-approval-title">{t("agent-approval-title")}</div>
      <div class="agent-approval-tool">{t(toolLabelId(props.request.toolName))}</div>
      <div class="agent-approval-detail-label">{t("agent-approval-detail")}</div>
      <dl class="agent-approval-detail">
        <For each={rows()}>
          {([key, value]) => (
            <div class="agent-approval-row">
              <dt>{key}</dt>
              <dd>{value}</dd>
            </div>
          )}
        </For>
      </dl>
      <Show when={approvalNoteId(props.request.toolName)}>
        {(note) => <div class="agent-approval-note">{t(note())}</div>}
      </Show>
      <div class="agent-approval-hint">{t("agent-approval-hint")}</div>
      <DialogActions
        class="agent-approval-actions"
        cancel={
          <button
            type="button"
            class="agent-approval-dismiss"
            onClick={() => props.onDecide(false)}
          >
            {t("agent-approval-deny")}
          </button>
        }
        primary={
          <button type="button" class="agent-approval-approve" onClick={() => props.onDecide(true)}>
            {t("agent-approval-approve")}
          </button>
        }
      />
    </div>
  );
}

/** The agent panel: a chat that remembers, with the controls a chat needs.
 *
 *  What it does **not** have yet: tools. So it can answer and reason, but cannot read
 *  or change the graph — and the panel says so in as many words, because a chat that
 *  silently cannot see your notes is worse than one that tells you why.
 *
 *  Lazy-loaded (see `src/App.tsx`): the SDK never loads until a prompt is sent.
 */
export function AgentPanel(props: { host?: AgentPanelHost } = {}): JSX.Element {
  const host = (): AgentPanelHost => props.host ?? (sharedAgentHost() as AgentPanelHost);

  const [draft, setDraft] = createSignal("");
  const [historyOpen, setHistoryOpen] = createSignal(false);
  const [catalogue, setCatalogue] = createSignal<readonly ModelChoice[]>([]);
  const [catalogueFailed, setCatalogueFailed] = createSignal(false);
  const [attachRefusal, setAttachRefusal] = createSignal<AttachmentRefusal | null>(null);
  const [dropping, setDropping] = createSignal(false);
  /** The write the user is being asked to approve, if any. The loop is blocked on the
   *  answer, so the card is the only thing standing between the model and the graph. */
  const [approval, setApproval] = createSignal<ApprovalRequest | null>(null);
  /** The last task's git run, once it opened one: what "Undo this task" reverts. `null`
   *  means there is nothing to revert — a graph that is not a work tree, or no writes. */
  const [run, setRun] = createSignal<string | null>(null);
  const [reverting, setReverting] = createSignal(false);
  let active: Task | null = null;
  let disposed = false;
  let transcript: HTMLDivElement | undefined;

  onCleanup(() => {
    disposed = true;
    // A panel that closes mid-run must not leave a task writing into a dead view,
    // and a run is a model call the user is paying for. The conversation survives
    // (it lives in the store, not here), so reopening shows what was streamed so far.
    void active?.cancel();
  });

  const conversation = (): Conversation | undefined => activeConversation();

  /** Whether a task is running for the conversation on screen. */
  const running = (): boolean => {
    const current = conversation();
    return !!current && (current.busy || current.compacting);
  };

  /** The reason to show, if any: what the shared state says now, or the refusal a run
   *  hit. Derived, so saving a key in Settings clears this panel's notice while it is
   *  still open behind the dialog (src/agent/state.ts). */
  const notice = (): AgentUnavailableReason | null => {
    const current = agentState();
    if (current && !current.enabled) return "disabled";
    if (current && !current.hasKey) return "no-key";
    return conversation()?.refusal ?? null;
  };

  /** Whether the notice is a reason that stops *this* panel from sending: missing
   *  configuration. "Busy" is a race with another view's task, so the button stays
   *  live — retrying is exactly the right response, and it clears the notice. */
  const blocked = (): boolean => {
    const reason = notice();
    return reason === "disabled" || reason === "no-key";
  };

  // Durable history: hydrate what a previous window left, and keep the file in step
  // from here on. **Once per window**, not once per panel open — a run continues when
  // the panel closes, and its transcript has to keep being saved.
  onMount(() => {
    const port = historyPort(host());
    if (port) installHistoryOnce(port);
  });

  // Closing the panel writes immediately: nothing should sit in a debounce timer.
  onCleanup(() => {
    void flushHistory();
  });

  // A state that *can* run clears a refusal the state did not cause — a busy run that
  // has since finished must not keep the panel disabled. `untrack` is load-bearing:
  // reading the refusal here would make the effect re-run on every refusal change and
  // clear the one a run just reported.
  createEffect(() => {
    const current = agentState();
    if (!current?.enabled || !current.hasKey) return;
    untrack(() => {
      const cv = conversation();
      if (cv?.refusal) setRefusal(cv.id, null);
    });
  });

  // Keep the newest turn in view. Reading the signals is what subscribes this effect
  // to them; the scroll itself waits a microtask so it measures the rendered text.
  createEffect(() => {
    void conversation()?.blocks.length;
    void conversation()?.live?.text;
    queueMicrotask(() => {
      if (transcript) transcript.scrollTop = transcript.scrollHeight;
    });
  });

  // Publish what Rust says, and make sure there is a conversation to render. A read
  // that fails leaves the panel usable: `send` reports the real reason a moment later.
  void (async () => {
    try {
      const state = await host().featureState();
      const mode = await host().mode();
      if (disposed) return;
      publishAgentState(state);
      if (!activeConversation()) startConversation(state.model, mode);
    } catch {
      // No state, no mode: start on the documented defaults and let the first send
      // say what is actually wrong.
      if (!disposed && !activeConversation()) {
        startConversation(AGENT_DEFAULT_MODEL, AGENT_DEFAULT_MODE);
      }
    }
  })();

  // The model list. A failure is not the panel's failure — the picker says it could
  // not load, and still offers the current model and a typed id.
  void (async () => {
    try {
      const models = await host().modelsCatalog();
      if (!disposed) setCatalogue(models);
    } catch {
      if (!disposed) setCatalogueFailed(true);
    }
  })();

  const noticeText = (reason: AgentUnavailableReason): string => {
    switch (reason) {
      case "disabled":
        return t("agent-panel-unavailable-disabled");
      case "no-key":
        return t("agent-panel-unavailable-no-key");
      case "busy":
        return t("agent-panel-unavailable-busy");
    }
  };

  const refusalText = (reason: AttachmentRefusal): string => {
    switch (reason) {
      case "too-many":
        return t("agent-attach-too-many", { max: MAX_ATTACHMENTS });
      case "too-large":
        return t("agent-attach-too-large");
      case "not-supported":
        return t("agent-attach-not-supported");
      case "unreadable":
        return t("agent-attach-unreadable");
    }
  };

  /** Show a failure once. The SDK emits `run-failed` and the worker may *also* report
   *  a thrown run, so the same text can arrive twice; a second identical line would
   *  only look like two failures. */
  const fail = (id: string, text: string) => {
    const last = byId(id)?.blocks.at(-1);
    if (last?.kind === "error" && last.text === text) return;
    appendBlock(id, { kind: "error", text });
  };

  const applyEvent = (id: string, event: RuntimeEvent) => {
    if (disposed) return;
    if (event.type === "assistant-text-delta" || event.type === COMPACT_DELTA) {
      appendLiveText(id, event.text ?? "");
      return;
    }
    if (event.type === "assistant-reasoning-delta") {
      appendLiveReasoning(id, event.text ?? "");
      return;
    }
    if (event.type === "status-notice" && event.message) {
      // The SDK's notices are developer-facing English; they are shown as notes, and
      // never mistaken for Tine's own UI text.
      appendBlock(id, { kind: "note", text: event.message });
      return;
    }
    if (event.type === "tool-started" && event.toolCallId && event.toolName) {
      // The tool's *name* is the model's interface, so the row's label is translated
      // here (the store holds no catalog) from the tool's catalog entry.
      startTool(id, event.toolCallId, t(toolLabelId(event.toolName)));
      return;
    }
    if (event.type === "tool-finished" && event.toolCallId) {
      finishTool(id, event.toolCallId, event.isError ? "error" : "ok", event.reason, event.error);
      return;
    }
    if (event.type === "run-failed" && event.error) fail(id, event.error);
    // Every other event only orders the UI (and none of them are tool events yet:
    // the slate has no tools).
  };

  /** Finish a turn: keep what it produced, reasoning first, because that is the order
   *  the model produced it in. */
  const settle = (id: string, outputText: string) => {
    const turn = byId(id)?.live ?? null;
    if (turn?.reasoning) appendBlock(id, { kind: "reasoning", text: turn.reasoning });
    const text = turn?.text || outputText;
    if (text) appendBlock(id, { kind: "assistant", text });
    setLive(id, null);
  };

  const handlers = (id: string): TaskHandlers => ({
    onEvent: (event) => applyEvent(id, event),
    // A write the model wants to make: show it, and wait. The task is what the answer
    // goes back through, so the card and the task cannot drift apart.
    onApproval: (request) => {
      if (!disposed) setApproval(request);
    },
    // The task's run, opened when its first write needed one. A task that only read has
    // nothing to undo, and neither has a graph that is not a work tree.
    onRun: (value) => {
      if (!disposed) setRun(value);
    },
    onDone: (result) => {
      setApproval(null);
      settle(id, result.outputText);
      addUsage(id, usageNumbers(result.usage));
    },
    onFailed: (message) => {
      // A task that failed cannot still be waiting on an approval.
      setApproval(null);
      fail(id, message);
    },
  });

  /** Report a refusal that stopped a task before it started (or a thrown run). */
  const report = (id: string, error: unknown) => {
    if (error instanceof AgentUnavailable) setRefusal(id, error.reason);
    else fail(id, error instanceof Error ? error.message : String(error));
  };

  const send = async () => {
    const cv = conversation();
    if (!cv || running()) return;
    const input = draft().trim();
    const files = cv.pending.slice();
    if (!input && files.length === 0) return;
    setDraft("");
    setRefusal(cv.id, null);
    setAttachRefusal(null);
    appendBlock(cv.id, {
      kind: "user",
      text: input,
      // Images keep their data URL so the thumbnail survives a re-render; text files
      // keep only their name, because the bytes are in the message the model got.
      ...(files.length
        ? {
            files: files.map((file) => ({
              name: file.name,
              kind: file.kind,
              ...(file.kind === "image" ? { data: file.data } : {}),
            })),
          }
        : {}),
    });
    takePending(cv.id);
    setLive(cv.id, { text: "", reasoning: "" });
    setBusy(cv.id, true);
    try {
      const task = await host().sendMessage(
        cv.id,
        input,
        { mode: cv.mode, model: cv.model, attachments: files },
        handlers(cv.id),
      );
      active = task;
      await task.done;
    } catch (error) {
      report(cv.id, error);
    } finally {
      active = null;
      if (!disposed) {
        setBusy(cv.id, false);
        setLive(cv.id, null);
      }
    }
  };

  const stop = () => void active?.cancel();

  /** Answer the write the card is showing. The task that asked is the one told. */
  const decide = (approved: boolean) => {
    const request = approval();
    if (!request) return;
    // Clear first: the host refuses a second answer to the same call, so a card that
    // stayed on screen after a click would look like a decision that did nothing.
    setApproval(null);
    active?.decideApproval(request.toolCallId, approved);
  };

  /**
   * Undo the last task's changes.
   *
   * This is the user's own write, made through the agent's path: the click is the
   * consent, and `run revert` keeps whatever they changed after the agent did. The run
   * is dropped on success — there is nothing left to undo — and a failure is shown as
   * the graph's own sentence, never as a silent nothing.
   */
  const revert = async () => {
    const id = run();
    if (!id || reverting()) return;
    const cv = conversation();
    setReverting(true);
    try {
      await host().revertRun?.(id);
      setRun(null);
      if (cv && !disposed) appendBlock(cv.id, { kind: "note", text: t("agent-run-reverted") });
    } catch (error) {
      if (cv && !disposed) {
        const reason = error instanceof Error ? error.message : String(error);
        fail(cv.id, t("agent-run-revert-failed", { reason }));
      }
    } finally {
      setReverting(false);
    }
  };

  /**
   * Compact the conversation: summarise it, then continue from the summary.
   *
   * The summary streams into the live area, labelled as a compaction rather than as
   * an answer (see the transcript below), and the transcript is replaced only on
   * success — the worker makes the same promise, so a failure costs nothing.
   */
  const compact = async () => {
    const cv = conversation();
    if (!cv || running() || cv.blocks.length === 0) return;
    setRefusal(cv.id, null);
    setLive(cv.id, { text: "", reasoning: "" });
    setCompacting(cv.id, true);
    try {
      const task = await host().compact(cv.id, cv.model, {
        onEvent: (event) => {
          if (event.type === COMPACT_DELTA) appendLiveText(cv.id, event.text ?? "");
        },
        onCompacted: (summary) => {
          if (summary) replaceWithSummary(cv.id, summary);
          else appendBlock(cv.id, { kind: "note", text: t("agent-compacted-nothing") });
        },
        onFailed: (message) => fail(cv.id, message),
      });
      active = task;
      await task.done;
    } catch (error) {
      report(cv.id, error);
    } finally {
      active = null;
      if (!disposed) {
        setCompacting(cv.id, false);
        setLive(cv.id, null);
      }
    }
  };

  /** Read picked or dropped files into the conversation's pending attachments. */
  const attach = async (files: readonly File[]) => {
    const cv = conversation();
    if (!cv || files.length === 0) return;
    setAttachRefusal(null);
    const results = await readAttachments(files, cv.pending.length);
    if (disposed) return;
    for (const result of results) {
      if (result.attachment) addPending(cv.id, result.attachment);
      else if (result.refusal) setAttachRefusal(result.refusal);
    }
  };

  /** Switch Plan/Act. Applied to this conversation, remembered device-wide so the
   *  next conversation starts where the user left off. */
  const chooseMode = (next: AgentMode) => {
    const cv = conversation();
    if (!cv) return;
    setMode(cv.id, next);
    // The conversation's own mode is already set; failing to remember it for the next
    // one is worth a log line, not a notice in the user's way.
    void host()
      .setMode(next)
      .catch((error) => dbg(`agent: the mode could not be remembered: ${String(error)}`));
  };

  /** Choose a model for this conversation. It continues on the new model with the
   *  transcript it already has, and the picker's context figure comes with it. */
  const chooseModel = (choice: ModelChoice) => {
    const cv = conversation();
    if (!cv) return;
    setModel(cv.id, choice.id, choice.contextLength ?? null);
  };

  /** A fresh conversation, on the same model and mode as this one. */
  const newChat = () => {
    const cv = conversation();
    const model = cv?.model ?? agentState()?.model ?? AGENT_DEFAULT_MODEL;
    startConversation(model, cv?.mode ?? AGENT_DEFAULT_MODE, cv?.contextLength ?? null);
    setDraft("");
    setAttachRefusal(null);
    setHistoryOpen(false);
  };

  /** Attaching to a model that cannot see images is a refusal the provider would make;
   *  saying it here is cheaper and clearer than a failed run. */
  const visionWarning = (): boolean => {
    const cv = conversation();
    if (!cv || !cv.pending.some((file) => file.kind === "image")) return false;
    const known = catalogue().find((model) => model.id === cv.model);
    return !!known && !known.vision;
  };

  const meterPercent = (cv: Conversation): number | null => {
    const fraction = contextFraction(cv);
    return fraction === null ? null : Math.max(1, Math.round(fraction * 100));
  };

  /**
   * The account's spend, fetched only when asked.
   *
   * It is a request to OpenRouter (and a key read), so it is the user's to make: the
   * panel does not spend one on every render. The figure is the provider's own
   * accounting, which is the only thing that knows what else the key was used for.
   */
  const [spend, setSpend] = createSignal<AccountUsage | null>(null);
  const [spendError, setSpendError] = createSignal<string | null>(null);
  const [spending, setSpending] = createSignal(false);

  const checkSpend = async () => {
    setSpending(true);
    setSpendError(null);
    try {
      setSpend(await host().accountUsage());
    } catch (error) {
      // No key, a locked keychain, or the provider refusing: the sentence says which,
      // and it is the same sentence Rust would have logged.
      setSpend(null);
      setSpendError(error instanceof Error ? error.message : String(error));
    } finally {
      setSpending(false);
    }
  };

  return (
    <aside
      class="agent-panel"
      aria-label={t("agent-panel-title")}
      style={{ width: `${agentPanelWidth()}px` }}
    >
      {/* The drag handle: the same pattern as the reference sidebar's, so the two
          right-docked surfaces resize identically. The listeners go on the panel's
          *own* window realm (a frameless window and a workspace popup differ). */}
      <div
        class="agent-panel-resizer"
        data-agent-resizer
        onMouseDown={(event) => {
          event.preventDefault();
          const realm = windowOf(event.currentTarget as Element);
          const onMove = (move: MouseEvent) => resizeAgentPanel(realm.innerWidth - move.clientX);
          const onUp = () => {
            realm.removeEventListener("mousemove", onMove);
            realm.removeEventListener("mouseup", onUp);
            commitAgentPanelWidth();
          };
          realm.addEventListener("mousemove", onMove);
          realm.addEventListener("mouseup", onUp);
        }}
      />
      <div class="agent-panel-header">
        <span class="agent-panel-title">{t("agent-panel-title")}</span>
        <div class="agent-panel-actions">
          <button
            class="agent-icon-btn"
            type="button"
            data-agent-new
            title={t("agent-panel-new-chat")}
            aria-label={t("agent-panel-new-chat")}
            onClick={newChat}
          >
            <svg viewBox="0 0 24 24" class="agent-icon" aria-hidden="true">
              <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
            </svg>
          </button>
          <button
            class="agent-icon-btn"
            classList={{ active: historyOpen() }}
            type="button"
            data-agent-history-toggle
            title={t("agent-panel-history")}
            aria-label={t("agent-panel-history")}
            aria-expanded={historyOpen()}
            onClick={() => setHistoryOpen((open) => !open)}
          >
            <svg viewBox="0 0 24 24" class="agent-icon" aria-hidden="true">
              <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.7" />
              <path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
            </svg>
          </button>
          <button
            class="agent-icon-btn"
            type="button"
            data-agent-settings
            title={t("agent-panel-open-settings")}
            aria-label={t("agent-panel-open-settings")}
            onClick={openAgentSettings}
          >
            <svg viewBox="0 0 24 24" class="agent-icon" aria-hidden="true">
              <circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" stroke-width="1.7" />
              <path
                d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4L18 18M18 6l-1.6 1.6M7.6 16.4L6 18"
                fill="none"
                stroke="currentColor"
                stroke-width="1.6"
                stroke-linecap="round"
              />
            </svg>
          </button>
          <button
            class="agent-icon-btn agent-panel-close"
            type="button"
            data-agent-close
            title={t("agent-panel-close")}
            aria-label={t("agent-panel-close")}
            onClick={closeAgentPanel}
          >
            <svg viewBox="0 0 24 24" class="agent-icon" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
            </svg>
          </button>
        </div>
      </div>
      <Show when={historyOpen()}>
        <div class="agent-history" data-agent-history>
          <div class="agent-history-head">{t("agent-panel-history-title")}</div>
          <Show when={conversations().length === 0}>
            <div class="agent-history-note">{t("agent-panel-history-empty")}</div>
          </Show>
          <For each={conversations()}>
            {(item) => (
              <div class="agent-history-row" classList={{ active: item.id === conversation()?.id }}>
                <button
                  class="agent-history-open"
                  type="button"
                  data-agent-history-item={item.id}
                  onClick={() => {
                    selectConversation(item.id);
                    setHistoryOpen(false);
                  }}
                >
                  <span class="agent-history-title">
                    {item.title || t("agent-panel-history-untitled")}
                  </span>
                  <span class="agent-history-meta">
                    {t("agent-panel-history-count", {
                      count: item.blocks.filter((block) => block.kind === "user").length,
                    })}
                    {" · "}
                    {item.mode === "plan" ? t("agent-mode-plan") : t("agent-mode-act")}
                    {item.busy || item.compacting ? ` · ${t("agent-panel-thinking")}` : ""}
                  </span>
                </button>
                <button
                  class="agent-icon-btn"
                  type="button"
                  data-agent-history-delete={item.id}
                  title={t("agent-panel-history-delete")}
                  aria-label={t("agent-panel-history-delete")}
                  onClick={() => deleteConversation(item.id)}
                >
                  <svg viewBox="0 0 24 24" class="agent-icon" aria-hidden="true">
                    <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
                  </svg>
                </button>
              </div>
            )}
          </For>
          <div class="agent-history-note">{t("agent-panel-history-session-only")}</div>
        </div>
      </Show>
      <div
        class="agent-panel-transcript"
        ref={transcript}
        data-agent-transcript
        onDragOver={(event) => {
          event.preventDefault();
          if (!dropping()) setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDropping(false);
          void attach(Array.from(event.dataTransfer?.files ?? []));
        }}
      >
        <Show when={conversation()}>
          {(cv) => (
            <>
              <Show when={cv().blocks.length === 0 && !cv().live}>
                <div class="agent-panel-empty">{t("agent-panel-empty")}</div>
                {/* Stated before the user types, not discovered when a request for
                    their notes comes back with nothing. */}
                <div class="agent-panel-hint">{t("agent-panel-no-tools-hint")}</div>
              </Show>
              <For each={cv().blocks}>{(block) => <TranscriptRow block={block} />}</For>
              <Show when={cv().live}>
                {(turn) => (
                  <div
                    class="agent-block agent-block-live"
                    classList={{ "agent-block-compacting": cv().compacting }}
                    data-agent-block={cv().compacting ? "compacting" : "live"}
                  >
                    <Show when={cv().compacting}>
                      <span class="agent-block-label">{t("agent-compaction-running")}</span>
                    </Show>
                    <Show when={turn().reasoning}>
                      <div class="agent-block-reasoning">
                        <span class="agent-block-label">{t("agent-panel-reasoning")}</span>
                        {turn().reasoning}
                      </div>
                    </Show>
                    <Show when={turn().text}>
                      <div class="agent-block-text">{turn().text}</div>
                    </Show>
                    <Show when={!turn().text && !turn().reasoning}>
                      <div class="agent-panel-thinking">
                        {cv().compacting ? t("agent-compaction-running") : t("agent-panel-thinking")}
                      </div>
                    </Show>
                  </div>
                )}
              </Show>
            </>
          )}
        </Show>
      </div>
      <Show when={notice()}>
        {(reason) => (
          <div class="agent-panel-notice" role="status" data-agent-notice={reason()}>
            <div>{noticeText(reason())}</div>
            <button class="settings-btn" type="button" onClick={openAgentSettings}>
              {t("agent-panel-open-settings")}
            </button>
          </div>
        )}
      </Show>
      <div class="agent-panel-compose">
        <Show when={conversation()}>
          {(cv) => (
            <>
              <Show when={cv().pending.length > 0}>
                <div
                  class="agent-attachments"
                  data-agent-attachments
                  aria-label={t("agent-attach")}
                >
                  <For each={cv().pending}>
                    {(file) => (
                      <span class="agent-file-chip" data-agent-attachment={file.name}>
                        <Show
                          when={file.kind === "image"}
                          fallback={<span class="agent-file-icon">▤</span>}
                        >
                          <img class="agent-file-thumb-sm" src={file.data} alt="" />
                        </Show>
                        <span class="agent-file-name">{file.name}</span>
                        <span class="agent-file-size">{formatBytes(file.size)}</span>
                        <button
                          class="agent-file-remove"
                          type="button"
                          data-agent-attachment-remove={file.id}
                          title={t("agent-attach-remove", { name: file.name })}
                          aria-label={t("agent-attach-remove", { name: file.name })}
                          onClick={() => removePending(cv().id, file.id)}
                        >
                          ✕
                        </button>
                      </span>
                    )}
                  </For>
                </div>
              </Show>
              <Show when={visionWarning()}>
                <div class="agent-panel-hint agent-panel-warn" data-agent-vision-warning>
                  {t("agent-vision-warning")}
                </div>
              </Show>
            </>
          )}
        </Show>
        <Show when={attachRefusal()}>
          {(reason) => (
            <div class="agent-panel-hint agent-panel-warn" data-agent-attach-refusal={reason()}>
              {refusalText(reason())}
            </div>
          )}
        </Show>
        <Show when={dropping()}>
          <div class="agent-drop-hint">{t("agent-attach-drop")}</div>
        </Show>
        <Show when={approval()}>
          {(request) => <ApprovalCard request={request()} onDecide={decide} />}
        </Show>
        <Show when={run()}>
          <div class="agent-run-bar" data-agent-run>
            <span class="agent-run-hint">{t("agent-run-hint")}</span>
            <button
              type="button"
              class="agent-run-revert"
              data-agent-revert
              disabled={reverting()}
              onClick={() => void revert()}
            >
              {t("agent-run-revert")}
            </button>
          </div>
        </Show>
        <textarea
          class="agent-panel-input"
          aria-label={t("agent-panel-placeholder")}
          placeholder={t("agent-panel-placeholder")}
          rows={3}
          value={draft()}
          disabled={running()}
          data-agent-input
          onInput={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            // Enter sends; Shift+Enter is a newline, so a multi-line prompt works.
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <div class="agent-panel-controls">
          {/* Plan/Act, the model, the attachment picker and the send button share one
              row: they are the four things a user changes while composing, and putting
              them together is what makes the row worth having. */}
          <div class="agent-mode" role="group" aria-label={t("agent-mode-label")}>
            <For each={["plan", "act"] as const}>
              {(value) => (
                <button
                  class="agent-mode-button"
                  classList={{ active: (conversation()?.mode ?? AGENT_DEFAULT_MODE) === value }}
                  type="button"
                  data-agent-mode={value}
                  aria-pressed={(conversation()?.mode ?? AGENT_DEFAULT_MODE) === value}
                  title={value === "plan" ? t("agent-mode-plan-hint") : t("agent-mode-act-hint")}
                  onClick={() => chooseMode(value)}
                >
                  {value === "plan" ? t("agent-mode-plan") : t("agent-mode-act")}
                </button>
              )}
            </For>
          </div>
          <Show when={conversation()}>
            {(cv) => (
              <AgentModelPicker
                current={cv().model}
                models={catalogue()}
                failed={catalogueFailed()}
                disabled={running()}
                onChoose={chooseModel}
              />
            )}
          </Show>
          <label
            class="agent-icon-btn agent-attach-button"
            title={t("agent-attach")}
            data-agent-attach
          >
            <input
              class="agent-attach-input"
              type="file"
              multiple
              aria-label={t("agent-attach")}
              accept="image/*,text/*,.md,.markdown,.org,.txt,.json,.csv,.tsv,.log,.yml,.yaml,.toml,.xml,.svg,.js,.ts,.tsx,.py,.rs,.go,.sh,.css,.html"
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                // Clear it, so picking the same file twice in a row still fires.
                event.currentTarget.value = "";
                void attach(files);
              }}
            />
            <svg viewBox="0 0 24 24" class="agent-icon" aria-hidden="true">
              <path
                d="M20.4 11.6l-8.1 8.1a5.4 5.4 0 01-7.6-7.6l8.1-8.1a3.6 3.6 0 015.1 5.1l-8.1 8.1a1.8 1.8 0 01-2.5-2.5l7.4-7.4"
                fill="none"
                stroke="currentColor"
                stroke-width="1.6"
                stroke-linecap="round"
              />
            </svg>
          </label>
          <Show
            when={running()}
            fallback={
              <button
                class="settings-btn"
                type="button"
                data-agent-send
                disabled={
                  blocked() || (!draft().trim() && (conversation()?.pending.length ?? 0) === 0)
                }
                onClick={() => void send()}
              >
                {t("agent-panel-send")}
              </button>
            }
          >
            <button class="settings-btn danger" type="button" data-agent-stop onClick={stop}>
              {t("agent-panel-stop")}
            </button>
          </Show>
        </div>
        <Show when={conversation()}>
          {(cv) => (
            <div class="agent-panel-meter-wrap" data-agent-meter-wrap>
            <div class="agent-panel-meter" data-agent-meter>
              <span class="agent-meter-tokens" data-agent-tokens>
                {t("agent-context-tokens", {
                  input: tokenLabel(cv().usage.inputTokens),
                  output: tokenLabel(cv().usage.outputTokens),
                })}
              </span>
              <Show when={cv().usage.cost > 0}>
                <span class="agent-meter-cost">
                  {t("agent-context-cost", { cost: costLabel(cv().usage.cost) })}
                </span>
              </Show>
              <Show when={meterPercent(cv())}>
                {(percent) => (
                  <span class="agent-meter-window">
                    {t("agent-context-window", {
                      percent: percent(),
                      size: contextLabel(cv().contextLength) ?? "",
                    })}
                  </span>
                )}
              </Show>
              <button
                class="agent-meter-spend-button"
                type="button"
                data-agent-spend-check
                disabled={spending()}
                title={t("agent-meter-spend-hint")}
                onClick={() => void checkSpend()}
              >
                {spending() ? t("agent-meter-spend-reading") : t("agent-meter-spend")}
              </button>
              <button
                class="agent-meter-compact"
                type="button"
                data-agent-compact
                disabled={running() || cv().blocks.length === 0}
                title={t("agent-compaction-hint")}
                onClick={() => void compact()}
              >
                {cv().compacting ? t("agent-compaction-running") : t("agent-compact")}
              </button>
            </div>
            {/* How full the context is, as a bar rather than a number: the figure is
                read at a glance, and the number stays beside it for the exact value. */}
            <Show when={meterPercent(cv())}>
              {(percent) => (
                <span
                  class="agent-meter-bar"
                  role="progressbar"
                  aria-label={t("agent-meter-bar-label")}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent()}
                  data-agent-meter-bar
                  data-agent-meter-level={percent() >= 80 ? "high" : "normal"}
                >
                  <span
                    class="agent-meter-fill"
                    data-agent-meter-fill
                    style={{ width: `${percent()}%` }}
                  />
                </span>
              )}
            </Show>
            <Show when={spend()}>
              {(usage) => (
                <span class="agent-meter-spend" data-agent-spend>
                  {spendSummary(usage())}
                </span>
              )}
            </Show>
            <Show when={spendError()}>
              {(reason) => (
                <span class="agent-meter-spend agent-meter-spend-error" data-agent-spend-error>
                  {t("agent-meter-spend-failed", { reason: reason() })}
                </span>
              )}
            </Show>
            </div>
          )}
        </Show>
      </div>
    </aside>
  );
}


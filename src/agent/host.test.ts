import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentHost, AgentUnavailable } from "./host";
import type { AgentIpc, AccountUsage, Unlisten } from "./ipc";
import type { StoredHistory } from "./history";
import type { AgentDelta, FeatureState, ModelCall, StreamEnd } from "./runtime/protocol";
import type { FromWorker, RuntimeEvent, ToWorker, ToolResult } from "./runtime/relay";
import type { TaskHandlers } from "./host";
import type { ModelChoice } from "./models";

/**
 * The graph read a tool call makes, stubbed at the `backend()` seam.
 *
 * The host deliberately calls the *backend* (a graph-scoped read that carries the
 * binding generation) rather than the agent's own IPC module, so this is where a test
 * stands in for the graph. `answer`/`refusal` are set per test; `gate` holds a read
 * open so a test can cancel a task underneath it.
 */
const graph = vi.hoisted(() => ({
  calls: [] as Array<{ verb: string; args: unknown; mode: string; approved?: boolean }>,
  answer: { text: "# Notes\n- the page's text", kind: "page" },
  refusal: null as { reason: string; message: string } | null,
  gate: null as Promise<void> | null,
  /** The run `run.begin` opens. `null` stands for a graph that is not a git work tree,
   *  where the verb refuses and a task writes without anything to undo. */
  run: "run-1" as string | null,
}));

vi.mock("../backend", () => ({
  backend: () => ({
    async agentVerb(call: { verb: string; args: unknown; mode: string; approved?: boolean }) {
      graph.calls.push(call);
      if (call.verb === "run.begin") {
        if (graph.run === null) {
          throw { reason: "verb-failed", message: "not-found: not a git work tree" };
        }
        return { text: `${graph.run}\n`, kind: "run", run: graph.run };
      }
      if (graph.gate) await graph.gate;
      if (graph.refusal) throw graph.refusal;
      return graph.answer;
    },
  }),
}));

/** The conversation the page routes its frames by. */
const CONVERSATION = "conv-1";

/** A stand-in for the agent worker: it records what the page sends it, and lets a
 *  test deliver what the worker would send back. */
class FakeWorker {
  static created: FakeWorker[] = [];
  /** Everything the page posted: frames to the worker, and tool results. */
  posted: (ToWorker | ToolResult)[] = [];
  onmessage: ((event: MessageEvent<FromWorker>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  terminated = false;

  constructor() {
    FakeWorker.created.push(this);
  }

  postMessage(message: ToWorker | ToolResult): void {
    this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  /** Deliver a worker→page message. */
  reply(message: FromWorker): void {
    this.onmessage?.({ data: message } as MessageEvent<FromWorker>);
  }

  /** The worker failed to start (a CSP refusal, a missing chunk). */
  fail(message: string): void {
    this.onerror?.({ message } as ErrorEvent);
  }
}

/** The model list Rust would answer with. */
const CATALOGUE: ModelChoice[] = [
  { id: "openrouter/auto", name: "Auto Router", vision: true, tools: true, contextLength: 200_000 },
  { id: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet 4.5", vision: true, tools: true },
];

/** A stand-in for Rust: it records the calls, and lets a test push frames. */
function fakeIpc(options: { enabled?: boolean; hasKey?: boolean } = {}) {
  const deltaHandlers: Array<(streamId: string, delta: AgentDelta) => void> = [];
  const endHandlers: Array<(streamId: string, end: StreamEnd) => void> = [];
  let refusal: string | null = null;
  let nextStream = 0;
  const started: ModelCall[] = [];
  const aborted: string[] = [];
  // The state Rust would report, mutated by the writes below the way the real
  // commands mutate the app's settings.
  const state: FeatureState = {
    enabled: options.enabled ?? true,
    hasKey: options.hasKey ?? true,
    model: "openrouter/auto",
  };
  const secrets: string[] = [];
  const appBools: Array<[string, boolean]> = [];
  const appStrings: Array<[string, string]> = [];
  let cleared = 0;
  // What `agent_account_usage` would answer, and how many times it was asked.
  let spend: AccountUsage = { isFreeTier: false };
  let usageReads = 0;
  // The durable history the host would read and write.
  let history: StoredHistory = { v: 1, conversations: [] };

  const ipc: AgentIpc = {
    async featureState() {
      return { ...state };
    },
    async setSecret(key) {
      secrets.push(key);
      state.hasKey = true;
      state.keySource = "store";
      state.backend = "os-vault";
      state.keyHint = "sk-o…cdef";
      return { ...state };
    },
    async clearSecret() {
      cleared += 1;
      state.hasKey = false;
      state.keySource = undefined;
      state.keyHint = undefined;
      return { ...state };
    },
    async setAppBool(key, value) {
      appBools.push([key, value]);
      state.enabled = value;
    },
    async setAppString(key, value) {
      appStrings.push([key, value]);
      state.model = value;
    },
    async getAppString(key, fallback) {
      return appStrings.find(([name]) => name === key)?.[1] ?? fallback;
    },
    async modelsCatalog() {
      return CATALOGUE;
    },
    async accountUsage() {
      usageReads += 1;
      return spend;
    },
    async historyLoad() {
      return history;
    },
    async historySave(document) {
      history = document;
      return { conversations: document.conversations.length, bytes: 0 };
    },
    async startModelCall(call) {
      started.push(call);
      if (refusal) throw new Error(refusal);
      nextStream += 1;
      return `stream-${nextStream}`;
    },
    async abortModelCall(streamId) {
      aborted.push(streamId);
      return true;
    },
    async onModelDelta(handler): Promise<Unlisten> {
      deltaHandlers.push(handler);
      return () => {};
    },
    async onModelEnd(handler): Promise<Unlisten> {
      endHandlers.push(handler);
      return () => {};
    },
  };

  return {
    ipc,
    started,
    aborted,
    secrets,
    appBools,
    appStrings,
    cleared: () => cleared,
    setSpend: (next: AccountUsage) => {
      spend = next;
    },
    usageReads: () => usageReads,
    readHistory: () => history,
    refuse: (message: string) => {
      refusal = message;
    },
    pushDelta: (streamId: string, delta: AgentDelta) =>
      deltaHandlers.forEach((handler) => handler(streamId, delta)),
    pushEnd: (streamId: string, end: StreamEnd) =>
      endHandlers.forEach((handler) => handler(streamId, end)),
  };
}

/** Let pending microtasks settle: `startModelCall` resolves in one. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Start a task and hand back the worker the page created for it. */
async function started(
  host: AgentHost,
  input = "hi",
  handlers: TaskHandlers = {},
  conversationId = CONVERSATION,
) {
  const starting = host.sendMessage(conversationId, input, { mode: "act" }, handlers);
  const worker = await vi.waitFor(() => {
    const created = FakeWorker.created.at(-1);
    if (!created) throw new Error("the host has not created a worker yet");
    return created;
  });
  worker.reply({ kind: "ready" });
  return { task: await starting, worker };
}

/** The model frames the page sent, without the `run` message it opens with. */
const frames = (worker: FakeWorker) => worker.posted.filter((message) => message.kind !== "run");

/** The model call a worker asks for, as the page must answer it. */
function modelCall(conversationId: string, callId = "call-1"): FromWorker {
  return {
    kind: "modelCall",
    conversationId,
    callId,
    call: { model: "openrouter/auto", messages: [] },
  } as FromWorker;
}

beforeEach(() => {
  FakeWorker.created = [];
  vi.stubGlobal("Worker", FakeWorker);
  graph.calls = [];
  graph.answer = { text: "# Notes\n- the page's text", kind: "page" };
  graph.refusal = null;
  graph.gate = null;
  graph.run = "run-1";
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the page relay", () => {
  it("starts a call in Rust, streams its frames on, and reports the result", async () => {
    const rust = fakeIpc();
    const host = new AgentHost(rust.ipc);
    const events: RuntimeEvent[] = [];
    const results: unknown[] = [];
    const { task, worker } = await started(host, "summarise my notes", {
      onEvent: (event) => events.push(event),
      onDone: (result) => results.push(result),
    });

    // The worker is told which conversation to run, with the model Rust configured
    // and the mode the panel chose.
    expect(worker.posted).toEqual([
      {
        kind: "run",
        conversationId: CONVERSATION,
        input: "summarise my notes",
        model: "openrouter/auto",
        mode: "act",
      },
    ]);

    // The worker asks for the call; the page makes it.
    worker.reply(modelCall(CONVERSATION));
    expect(frames(worker)).toEqual([]);
    await settle();
    expect(rust.started).toHaveLength(1);
    expect(rust.started[0].model).toBe("openrouter/auto");

    // Rust's frames go back to the worker verbatim, tagged with the call id.
    rust.pushDelta("stream-1", { kind: "text", text: "You have two notes." });
    rust.pushEnd("stream-1", { ok: true, reason: "stop" });
    expect(frames(worker)).toEqual([
      {
        kind: "modelDelta",
        conversationId: CONVERSATION,
        callId: "call-1",
        delta: { kind: "text", text: "You have two notes." },
      },
      { kind: "modelEnd", conversationId: CONVERSATION, callId: "call-1", end: { ok: true, reason: "stop" } },
    ]);

    // The loop's own events and its result reach the caller's handlers.
    worker.reply({
      kind: "event",
      conversationId: CONVERSATION,
      event: { type: "assistant-text-delta", text: "You have two notes." },
    });
    worker.reply({
      kind: "done",
      conversationId: CONVERSATION,
      status: "completed",
      outputText: "You have two notes.",
      usage: { totalCost: 0.001 },
    });
    await task.done;

    expect(events).toEqual([{ type: "assistant-text-delta", text: "You have two notes." }]);
    expect(results).toEqual([
      {
        status: "completed",
        outputText: "You have two notes.",
        usage: { totalCost: 0.001 },
      },
    ]);
  });

  it("drops a frame for some other stream once the stream id is known", async () => {
    const rust = fakeIpc();
    const host = new AgentHost(rust.ipc);
    const { worker } = await started(host);
    worker.reply(modelCall(CONVERSATION));
    await settle();

    // A stream this page is not reading: a late frame from the run before it.
    rust.pushDelta("stream-99", { kind: "text", text: "not mine" });
    expect(frames(worker)).toEqual([]);

    rust.pushDelta("stream-1", { kind: "text", text: "mine" });
    expect(frames(worker)).toHaveLength(1);
  });

  it("turns a refusal from Rust into a failed model call, so the loop cannot hang", async () => {
    const rust = fakeIpc();
    rust.refuse("agent_disabled");
    const host = new AgentHost(rust.ipc);
    const { worker } = await started(host);

    worker.reply(modelCall(CONVERSATION));
    await settle();

    expect(frames(worker)).toEqual([
      {
        kind: "modelEnd",
        conversationId: CONVERSATION,
        callId: "call-1",
        end: {
          ok: false,
          reason: "error",
          // Not retryable: no key or no flag cannot be fixed by trying again.
          error: { message: "agent_disabled", class: "unknown", retryable: false },
        },
      },
    ]);
  });

  it("cancels through the loop first, then the HTTP stream", async () => {
    const rust = fakeIpc();
    const host = new AgentHost(rust.ipc);
    const { task, worker } = await started(host);
    worker.reply(modelCall(CONVERSATION));
    await settle();

    await task.cancel();
    expect(worker.posted).toContainEqual({ kind: "abort", conversationId: CONVERSATION });
    // Rust is what actually frees the connection.
    expect(rust.aborted).toEqual(["stream-1"]);
    await task.done;

    // A frame arriving after the cancel reaches nobody.
    const posted = frames(worker).length;
    rust.pushDelta("stream-1", { kind: "text", text: "too late" });
    expect(frames(worker)).toHaveLength(posted);
  });

  it("refuses a run before importing anything, with a reason the UI can localize", async () => {
    const disabled = new AgentHost(fakeIpc({ enabled: false }).ipc);
    await expect(disabled.sendMessage(CONVERSATION, "hi", { mode: "act" })).rejects.toBeInstanceOf(
      AgentUnavailable,
    );
    await expect(disabled.sendMessage(CONVERSATION, "hi", { mode: "act" })).rejects.toMatchObject({
      reason: "disabled",
    });
    // Nothing agent-related was ever created.
    expect(FakeWorker.created).toEqual([]);

    const keyless = new AgentHost(fakeIpc({ hasKey: false }).ipc);
    await expect(
      keyless.sendMessage(CONVERSATION, "hi", { mode: "act" }),
    ).rejects.toMatchObject({ reason: "no-key" });

    const rust = fakeIpc();
    const host = new AgentHost(rust.ipc);
    const { task, worker } = await started(host);
    await expect(host.sendMessage("conv-2", "another", { mode: "act" })).rejects.toMatchObject({
      reason: "busy",
    });
    worker.reply({
      kind: "done",
      conversationId: CONVERSATION,
      status: "completed",
      outputText: "",
      usage: {},
    });
    await task.done;
  });

  it("stores the key and renders what Rust reports, never the key itself", async () => {
    const rust = fakeIpc();
    const host = new AgentHost(rust.ipc);

    const stored = await host.setKey("sk-or-v1-0123456789abcdef");
    expect(rust.secrets).toEqual(["sk-or-v1-0123456789abcdef"]);
    // The reply carries a mask and where the key lives, never the secret.
    expect(stored).toMatchObject({
      hasKey: true,
      keySource: "store",
      backend: "os-vault",
      keyHint: "sk-o…cdef",
    });
    expect(JSON.stringify(stored)).not.toContain("0123456789abcdef");
    // The cache answers from the state Rust just reported.
    expect(await host.featureState()).toEqual(stored);

    const after = await host.clearKey();
    expect(rust.cleared()).toBe(1);
    expect(after.hasKey).toBe(false);
  });

  it("writes the flag and the model as device settings, then re-reads them", async () => {
    const rust = fakeIpc({ enabled: false });
    const host = new AgentHost(rust.ipc);
    expect((await host.featureState()).enabled).toBe(false);

    // The flag is a Rust-read device setting: written through the generic settings
    // command and then re-read, so the UI renders what Rust will act on.
    expect((await host.setEnabled(true)).enabled).toBe(true);
    expect(rust.appBools).toEqual([["agent_enabled", true]]);

    // An empty model falls back to the default rather than unsetting the key.
    await host.setModel("  ");
    expect(rust.appStrings).toEqual([["agent_openrouter_model", "openrouter/auto"]]);
  });

  it("fails the task when the worker cannot start at all", async () => {
    const host = new AgentHost(fakeIpc().ipc);
    const starting = host.sendMessage(CONVERSATION, "hi", { mode: "act" });
    const worker = await vi.waitFor(() => {
      const created = FakeWorker.created.at(-1);
      if (!created) throw new Error("no worker yet");
      return created;
    });
    worker.fail("CSP refused the worker");
    await expect(starting).rejects.toThrow(/CSP refused the worker/);
  });

  it("asks the worker to compact a conversation and reports the summary", async () => {
    const rust = fakeIpc();
    const host = new AgentHost(rust.ipc);
    const summaries: string[] = [];
    const starting = host.compact(CONVERSATION, "openrouter/auto", {
      onCompacted: (summary) => summaries.push(summary),
    });
    const worker = await vi.waitFor(() => {
      const created = FakeWorker.created.at(-1);
      if (!created) throw new Error("no worker yet");
      return created;
    });
    worker.reply({ kind: "ready" });
    const task = await starting;

    // Compaction runs in the worker (the transcript lives there), so the page only
    // names the conversation and the model — no messages cross the port.
    expect(worker.posted).toEqual([
      { kind: "compact", conversationId: CONVERSATION, model: "openrouter/auto" },
    ]);

    // The summary streams as its own event kind, and the result ends the task.
    worker.reply({
      kind: "event",
      conversationId: CONVERSATION,
      event: { type: "compact-delta", text: "SUM" },
    });
    worker.reply({ kind: "compacted", conversationId: CONVERSATION, summary: "SUMMARY" });
    await task.done;
    expect(summaries).toEqual(["SUMMARY"]);
  });

  it("remembers the mode a new conversation starts in", async () => {
    const rust = fakeIpc();
    const host = new AgentHost(rust.ipc);
    // Nothing stored yet: the documented default, never a guess.
    expect(await host.mode()).toBe("act");
    await host.setMode("plan");
    expect(rust.appStrings).toEqual([["agent_mode", "plan"]]);
    expect(await host.mode()).toBe("plan");
  });

  it("passes the model catalogue through, for the picker and the meter", async () => {
    const host = new AgentHost(fakeIpc().ipc);
    expect(await host.modelsCatalog()).toEqual(CATALOGUE);
  });

  it("passes OpenRouter's account answer through unchanged", async () => {
    // The spend line is the provider's numbers or nothing: the host adds no rounding,
    // no zero-for-absent, and no key.
    const rust = fakeIpc();
    rust.setSpend({ totalCredits: 20, totalUsage: 3.5, isFreeTier: false });
    const host = new AgentHost(rust.ipc);
    expect(await host.accountUsage()).toEqual({
      totalCredits: 20,
      totalUsage: 3.5,
      isFreeTier: false,
    });
    expect(rust.usageReads()).toBe(1);
  });

  it("carries the history document both ways, whole", async () => {
    // The host adds nothing here: the panel owns the list and Rust owns the file, so
    // this is the seam that must not get clever.
    const rust = fakeIpc();
    const host = new AgentHost(rust.ipc);
    expect(await host.loadHistory()).toEqual({ v: 1, conversations: [] });

    const document = { v: 1, conversations: [{ id: "c1", blocks: [] }] };
    await host.saveHistory(document);
    expect(rust.readHistory()).toEqual(document);
  });
});

describe("the page's tool relay", () => {
  /** The tool call a worker asks the page to make. */
  function toolCall(conversationId: string, overrides: Record<string, unknown> = {}): FromWorker {
    return {
      kind: "toolCall",
      conversationId,
      toolCallId: "t1",
      verb: "page.show",
      args: { name: "Notes" },
      mode: "act",
      ...overrides,
    } as FromWorker;
  }

  const toolResults = (worker: FakeWorker) =>
    worker.posted.filter((message) => message.kind === "toolResult");

  it("makes the read through the graph-scoped backend and answers with the text", async () => {
    const host = new AgentHost(fakeIpc().ipc);
    const { worker } = await started(host);
    worker.reply(toolCall(CONVERSATION));
    await settle();

    // The verb, its arguments and the conversation's mode all reach Rust unchanged:
    // the mode is what Plan is enforced with, and the arguments are the model's.
    expect(graph.calls).toEqual([{ verb: "page.show", args: { name: "Notes" }, mode: "act" }]);
    expect(toolResults(worker)).toEqual([
      {
        kind: "toolResult",
        conversationId: CONVERSATION,
        toolCallId: "t1",
        ok: true,
        output: "# Notes\n- the page's text",
      },
    ]);
  });

  it("returns a refusal's sentence to the model and its reason to the panel", async () => {
    graph.refusal = {
      reason: "plan-is-read-only",
      message: "`page.delete` changes the graph, and this conversation is in Plan mode.",
    };
    const host = new AgentHost(fakeIpc().ipc);
    const { worker } = await started(host);
    worker.reply(toolCall(CONVERSATION, { verb: "page.delete", mode: "plan" }));
    await settle();

    // Not a failed run and not a silent nothing: the tool call has an outcome, the
    // model can read it, and the row can be labelled from the reason.
    expect(toolResults(worker)).toEqual([
      {
        kind: "toolResult",
        conversationId: CONVERSATION,
        toolCallId: "t1",
        ok: false,
        output: "`page.delete` changes the graph, and this conversation is in Plan mode.",
        reason: "plan-is-read-only",
      },
    ]);
  });

  it("drops a read that finishes after its task was cancelled", async () => {
    const host = new AgentHost(fakeIpc().ipc);
    const { task, worker } = await started(host);
    let open = () => {};
    graph.gate = new Promise<void>((resolve) => {
      open = resolve;
    });

    worker.reply(toolCall(CONVERSATION));
    await settle();
    expect(graph.calls).toHaveLength(1);

    // The user pressed Stop while the read was in flight.
    await task.cancel();
    open();
    await settle();

    // The answer belongs to a task that no longer exists: posting it would feed a
    // cancelled run's loop, and the worker drops it as well.
    expect(toolResults(worker)).toEqual([]);
  });
});

/**
 * The approval relay (Phase 2): a write is put to the user before it runs, and the loop
 * is blocked until they answer. These are the cases where that could go wrong — an
 * answer arriving twice, a card nobody can show, a task that ends mid-question.
 */
describe("the approval relay", () => {
  /** A write waiting for the user's decision, as the loop asks for it. */
  function approval(conversationId: string, overrides: Record<string, unknown> = {}): FromWorker {
    return {
      kind: "approvalRequest",
      conversationId,
      toolCallId: "t1",
      toolName: "insert_blocks",
      input: { journal: "today", content: "bought milk" },
      ...overrides,
    } as FromWorker;
  }

  const approvalResults = (worker: FakeWorker) =>
    worker.posted.filter((message) => message.kind === "approvalResult");

  it("puts a write to the panel, and sends the decision back to the loop", async () => {
    const seen: unknown[] = [];
    const host = new AgentHost(fakeIpc().ipc);
    const { task, worker } = await started(host, "hi", {
      onApproval: (request) => seen.push(request),
    });
    worker.reply(approval(CONVERSATION));
    await settle();

    // The panel is asked with the tool's name and the model's own arguments, and nothing
    // is answered until the user is: the loop is waiting on this.
    expect(seen).toEqual([
      {
        toolCallId: "t1",
        toolName: "insert_blocks",
        input: { journal: "today", content: "bought milk" },
      },
    ]);
    expect(approvalResults(worker)).toEqual([]);

    task.decideApproval("t1", true);
    expect(approvalResults(worker)).toEqual([
      { kind: "approvalResult", conversationId: CONVERSATION, toolCallId: "t1", approved: true },
    ]);

    // A second answer for the same call is dropped: a click that lands after the first
    // one must not decide the same write twice.
    task.decideApproval("t1", false);
    expect(approvalResults(worker)).toHaveLength(1);
  });

  it("denies a write nobody can be asked about, rather than waiting forever", async () => {
    // Silence is not consent. A host with no card to show (a closed view, a headless
    // caller) cannot answer, so the write is refused and the loop is told why.
    const host = new AgentHost(fakeIpc().ipc);
    const { worker } = await started(host);
    worker.reply(approval(CONVERSATION));
    await settle();

    expect(approvalResults(worker)).toEqual([
      {
        kind: "approvalResult",
        conversationId: CONVERSATION,
        toolCallId: "t1",
        approved: false,
        reason: "No approval prompt is available, so nothing was changed.",
      },
    ]);
  });

  it("denies what is outstanding when the task is cancelled", async () => {
    const host = new AgentHost(fakeIpc().ipc);
    const { task, worker } = await started(host, "hi", { onApproval: () => {} });
    worker.reply(approval(CONVERSATION));
    await settle();

    // Stop, with the card up: the promise the loop is holding must settle, and it must
    // settle as "not approved" — the user never said yes.
    await task.cancel();
    const results = approvalResults(worker);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ approved: false });
  });

/**
 * The run lifecycle (Phase 2): a task's writes are one git run, so the whole task can be
 * undone at once. The page owns it — it is bookkeeping about the *task*, not something
 * the model asks for — and these are the rules that keep it honest: only a write opens
 * one, the rename never gets one, and a graph without git still writes.
 */
describe("the task's run", () => {
  /** A write, as the loop relays it once the user has approved it. */
  function write(verb: string, args: unknown, overrides: Record<string, unknown> = {}): FromWorker {
    return {
      kind: "toolCall",
      conversationId: CONVERSATION,
      toolCallId: "t2",
      verb,
      args,
      mode: "act",
      approved: true,
      ...overrides,
    } as FromWorker;
  }

  /** A read, as the loop relays it: no approval, no run, nothing stamped. */
  function read(): FromWorker {
    return {
      kind: "toolCall",
      conversationId: CONVERSATION,
      toolCallId: "t1",
      verb: "page.show",
      args: { name: "Notes" },
      mode: "act",
    } as FromWorker;
  }

  it("opens one run on the first write, and stamps it on that write", async () => {
    const host = new AgentHost(fakeIpc().ipc);
    const { worker } = await started(host);

    // A read first: a task that only reads must not open a run, because it has nothing
    // to undo and a run is a commit trail.
    worker.reply(read());
    await settle();
    expect(graph.calls.map((call) => call.verb)).toEqual(["page.show"]);

    worker.reply(write("block.add", { page: "Notes", content: "hi" }));
    await settle();

    // The run is opened once, before the write that needed it.
    expect(graph.calls.map((call) => call.verb)).toEqual(["page.show", "run.begin", "block.add"]);
    // The model's own arguments, plus who wrote it and which run it belongs to.
    expect(graph.calls[2]).toEqual({
      verb: "block.add",
      args: { page: "Notes", content: "hi", author: "agent:openrouter/auto", run: "run-1" },
      mode: "act",
      approved: true,
    });
  });

  it("reuses the run for the next write, and closes it when the task ends", async () => {
    const runs: (string | null)[] = [];
    const host = new AgentHost(fakeIpc().ipc);
    const { task, worker } = await started(host, "hi", { onRun: (run) => runs.push(run) });
    worker.reply(write("block.add", { page: "Notes", content: "one" }));
    await settle();
    worker.reply(write("block.add", { page: "Notes", content: "two" }, { toolCallId: "t3" }));
    await settle();

    // One run for the task, not one per write — that is what makes the task undoable as
    // a unit, and what the panel's "Undo this task" reverts.
    expect(graph.calls.filter((call) => call.verb === "run.begin")).toHaveLength(1);
    expect(runs).toEqual(["run-1"]);
    expect(graph.calls.at(-1)!.args).toMatchObject({ run: "run-1", content: "two" });

    // The task ends: its run is closed, so its commits squash into the one to revert.
    await task.cancel();
    await settle();
    expect(graph.calls.map((call) => call.verb)).toContain("run.end");
  });

  it("never stamps a run on a rename, which refuses one", async () => {
    // `page.rename` refuses `run` outright (a rename rewrites references graph-wide),
    // so stamping one would turn the write into a refusal. It takes no author either:
    // the verb has no field for one.
    const host = new AgentHost(fakeIpc().ipc);
    const { worker } = await started(host);
    worker.reply(write("page.rename", { old: "A", new: "B" }));
    await settle();

    expect(graph.calls).toEqual([
      { verb: "page.rename", args: { old: "A", new: "B" }, mode: "act", approved: true },
    ]);
  });

  it("writes without a run when the graph has none, and says so", async () => {
    // Not a git work tree: `run.begin` refuses, and the write still goes through — the
    // guarded save does not need git. The panel is told there is nothing to undo.
    graph.run = null;
    const runs: (string | null)[] = [];
    const host = new AgentHost(fakeIpc().ipc);
    const { worker } = await started(host, "hi", { onRun: (run) => runs.push(run) });
    worker.reply(write("block.add", { page: "Notes", content: "hi" }));
    await settle();

    expect(runs).toEqual([null]);
    expect(graph.calls.map((call) => call.verb)).toEqual(["run.begin", "block.add"]);
    expect(graph.calls[1].args).toEqual({
      page: "Notes",
      content: "hi",
      author: "agent:openrouter/auto",
    });
    // And it is not retried on the next write: one refusal is the answer.
    worker.reply(write("block.add", { page: "Notes", content: "again" }, { toolCallId: "t3" }));
    await settle();
    expect(graph.calls.filter((call) => call.verb === "run.begin")).toHaveLength(1);
  });

  it("reverts a run the user asks for, through the same path", async () => {
    // The click is the consent, so this is the one write the user makes through the
    // agent's path — and it is the same command, so the same guards apply.
    const host = new AgentHost(fakeIpc().ipc);
    await host.revertRun("run-9");
    expect(graph.calls).toEqual([
      { verb: "run.revert", args: { run: "run-9" }, mode: "act", approved: true },
    ]);
  });
});


  it("carries the decision through to the graph call", async () => {
    // Rust refuses a write that arrives without this, so the page must not drop it on
    // the way — and it is only ever set for a write, never for a read.
    const host = new AgentHost(fakeIpc().ipc);
    const { worker } = await started(host);
    worker.reply({
      kind: "toolCall",
      conversationId: CONVERSATION,
      toolCallId: "t1",
      verb: "block.add",
      args: { page: "Notes", content: "hello" },
      mode: "act",
      approved: true,
    } as FromWorker);
    await settle();

    expect(graph.calls).toEqual([
      { verb: "run.begin", args: {}, mode: "act", approved: true },
      {
        verb: "block.add",
        args: {
          page: "Notes",
          content: "hello",
          author: "agent:openrouter/auto",
          run: "run-1",
        },
        mode: "act",
        approved: true,
      },
    ]);
  });
});


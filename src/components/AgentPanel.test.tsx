import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import type {
  AccountUsage,
  AgentMode,
  FeatureState,
  ModelChoice,
  SendOptions,
  StoredHistory,
  TaskHandlers,
} from "../agent";
import { uninstallHistory } from "../agent";
import { AgentUnavailable, publishAgentState, resetConversations } from "../agent";
import { closeSettings, settingsTabRequest } from "../ui";
import { AgentPanel, type AgentPanelHost } from "./AgentPanel";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const CATALOGUE: ModelChoice[] = [
  { id: "openrouter/auto", name: "Auto Router", vision: true, tools: true, contextLength: 200_000 },
  {
    id: "anthropic/claude-sonnet-4.5",
    name: "Claude Sonnet 4.5",
    vision: true,
    tools: true,
    contextLength: 200_000,
  },
  { id: "local/llama", name: "Llama", vision: false, tools: false, contextLength: 8192 },
];

interface Sent {
  conversationId: string;
  input: string;
  options: SendOptions;
  handlers: TaskHandlers;
  settle: () => void;
}

interface Compaction {
  conversationId: string;
  model: string;
  handlers: TaskHandlers;
  settle: () => void;
}

/** A host the test drives: it records what the panel asked for, and lets a case
 *  stream deltas, fail, finish or hang as it likes. */
function drivingHost(
  state: Partial<FeatureState> = {},
  options: {
    mode?: AgentMode;
    catalogue?: ModelChoice[] | null;
    /** What OpenRouter would answer for the account's spend, or a refusal. */
    spend?: AccountUsage | { error: string };
    /** What the durable history holds, as the previous window left it. */
    history?: StoredHistory;
  } = {},
) {
  const sends: Sent[] = [];
  const compactions: Compaction[] = [];
  const modes: AgentMode[] = [];
  const historyWrites: StoredHistory[] = [];
  /** Every approval the panel answered, in order: `[toolCallId, approved]`. */
  const decisions: [string, boolean][] = [];
  /** Every run the panel asked to undo. */
  const reverted: string[] = [];
  let cancelled = 0;
  let spendReads = 0;

  const host: AgentPanelHost = {
    async featureState() {
      return { enabled: true, hasKey: true, model: "openrouter/auto", ...state };
    },
    async mode() {
      return options.mode ?? "act";
    },
    async modelsCatalog() {
      if (options.catalogue === null) throw new Error("the list is not reachable");
      return options.catalogue ?? CATALOGUE;
    },
    async accountUsage() {
      spendReads += 1;
      const spend = options.spend;
      if (spend && "error" in spend) throw new Error(spend.error);
      return spend ?? { isFreeTier: false };
    },
    async loadHistory() {
      return options.history ?? { v: 1, conversations: [] };
    },
    async saveHistory(document: StoredHistory) {
      historyWrites.push(document);
      return { conversations: document.conversations.length, bytes: 0 };
    },
    async setMode(mode) {
      modes.push(mode);
    },
    async revertRun(run: string) {
      reverted.push(run);
    },
    async sendMessage(conversationId, input, sendOptions, handlers = {}) {
      let settle: () => void = () => {};
      const done = new Promise<void>((resolve) => {
        settle = resolve;
      });
      sends.push({ conversationId, input, options: sendOptions, handlers, settle });
      return {
        conversationId,
        done,
        cancel: async () => {
          cancelled += 1;
          settle();
        },
        decideApproval: (toolCallId: string, approved: boolean) => {
          decisions.push([toolCallId, approved]);
        },
      };
    },
    async compact(conversationId, model, handlers = {}) {
      let settle: () => void = () => {};
      const done = new Promise<void>((resolve) => {
        settle = resolve;
      });
      compactions.push({ conversationId, model, handlers, settle });
      return {
        conversationId,
        done,
        cancel: async () => {
          cancelled += 1;
          settle();
        },
        // A compaction never writes, so nothing ever asks; the field is here because a
        // `Task` is a `Task`.
        decideApproval: (toolCallId: string, approved: boolean) => {
          decisions.push([toolCallId, approved]);
        },
      };
    },
  };

  return {
    host,
    sends,
    compactions,
    modes,
    decisions,
    reverted,
    cancelled: () => cancelled,
    last: () => sends.at(-1)!,
    lastCompaction: () => compactions.at(-1)!,
    spendReads: () => spendReads,
    historyWrites: () => historyWrites,
  };
}

/** A conversation as a previous window stored it. */
function storedConversation(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "conv-old",
    title: "yesterday's chat",
    createdAt: 1,
    updatedAt: 2,
    mode: "plan",
    model: "openrouter/auto",
    contextLength: 200_000,
    blocks: [{ kind: "user", text: "what is a block?" }],
    usage: { lastInputTokens: 1200, inputTokens: 1200, outputTokens: 40, cost: 0.003 },
    ...overrides,
  };
}

/** A host that refuses to start, the way `AgentHost` does. */
function refusingHost(reason: "disabled" | "no-key" | "busy", state: Partial<FeatureState> = {}) {
  return {
    async featureState() {
      return { enabled: true, hasKey: true, model: "openrouter/auto", ...state };
    },
    async mode() {
      return "act" as AgentMode;
    },
    async modelsCatalog() {
      return CATALOGUE;
    },
    async accountUsage() {
      return { isFreeTier: false };
    },
    async setMode() {},
    async sendMessage(): Promise<never> {
      throw new AgentUnavailable(reason, `${reason}: refused`);
    },
    async compact(): Promise<never> {
      throw new AgentUnavailable(reason, `${reason}: refused`);
    },
  } as AgentPanelHost;
}

function mount(host: AgentPanelHost) {
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <AgentPanel host={host} />, root);
  return { root, dispose };
}

const input = (root: HTMLElement) => root.querySelector<HTMLTextAreaElement>("[data-agent-input]")!;
const send = (root: HTMLElement) => root.querySelector<HTMLButtonElement>("[data-agent-send]");
const stop = (root: HTMLElement) => root.querySelector<HTMLButtonElement>("[data-agent-stop]");
const type = (field: HTMLTextAreaElement, value: string) => {
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
};
const click = (root: HTMLElement, selector: string) => {
  const button = root.querySelector<HTMLElement>(selector);
  if (!button) throw new Error(`no element ${selector}`);
  button.click();
  return button;
};

/** Drop files on the transcript, the way the browser would. */
function dropFiles(root: HTMLElement, files: File[]) {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { files } });
  root.querySelector("[data-agent-transcript]")!.dispatchEvent(event);
}

afterEach(() => {
  closeSettings();
  resetConversations();
  // History is installed once per *window*; a test file is many windows.
  uninstallHistory();
  publishAgentState({ enabled: true, hasKey: true, model: "openrouter/auto" });
  document.body.innerHTML = "";
});

describe("the agent panel", () => {
  it("streams the answer into the transcript and goes back to Send when it ends", async () => {
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();

    type(input(root), "What is a block?");
    send(root)!.click();
    await tick();
    // The prompt, the mode and the model went to the host as chosen, and it runs.
    expect(rust.last().input).toBe("What is a block?");
    expect(rust.last().options.mode).toBe("act");
    expect(rust.last().options.model).toBe("openrouter/auto");
    expect(root.textContent).toContain("What is a block?");
    expect(stop(root)).not.toBeNull();

    // Deltas arrive in pieces; the panel shows them as they come.
    rust.last().handlers.onEvent?.({ type: "assistant-text-delta", text: "A block " });
    await tick();
    rust.last().handlers.onEvent?.({ type: "assistant-text-delta", text: "is the unit." });
    await tick();
    expect(root.textContent).toContain("A block is the unit.");

    // The turn ends: the text stays, and Stop gives way to Send again.
    rust.last().handlers.onDone?.({
      status: "completed",
      outputText: "A block is the unit.",
      usage: { inputTokens: 1200, outputTokens: 40, totalCost: 0.003 },
    });
    rust.last().settle();
    await tick();
    expect(root.textContent).toContain("A block is the unit.");
    expect(stop(root)).toBeNull();
    expect(send(root)).not.toBeNull();
    // The meter shows what the turn cost, in the tokens the provider reported.
    expect(root.querySelector("[data-agent-tokens]")!.textContent).toContain("1.2k");
    dispose();
  });

  it("falls back to the final text when the model streamed nothing", async () => {
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();

    type(input(root), "Say hi");
    send(root)!.click();
    await tick();
    rust.last().handlers.onDone?.({ status: "completed", outputText: "Hello.", usage: null });
    rust.last().settle();
    await tick();

    expect(root.textContent).toContain("Hello.");
    dispose();
  });

  it("keeps the model's reasoning as its own, labelled block", async () => {
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();

    type(input(root), "Think about it");
    send(root)!.click();
    await tick();
    rust
      .last()
      .handlers.onEvent?.({ type: "assistant-reasoning-delta", text: "Weighing the options." });
    await tick();
    rust.last().handlers.onEvent?.({ type: "assistant-text-delta", text: "Here is the answer." });
    rust
      .last()
      .handlers.onDone?.({ status: "completed", outputText: "Here is the answer.", usage: null });
    rust.last().settle();
    await tick();

    expect(root.textContent).toContain("Weighing the options.");
    expect(root.textContent).toContain("Reasoning");
    // Reasoning precedes the answer it explains: that is the order it arrived in.
    const reasoning = root.querySelector('[data-agent-block="reasoning"]')!;
    const answer = root.querySelector('[data-agent-block="assistant"]')!;
    expect(reasoning.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    dispose();
  });

  it("offers Stop while a run is in flight, and cancels the task", async () => {
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();

    type(input(root), "A long one");
    send(root)!.click();
    await tick();
    expect(stop(root)!.textContent).toContain("Stop");

    stop(root)!.click();
    await tick();
    expect(rust.cancelled()).toBe(1);
    dispose();
  });

  it("shows a failure as what it is, with the model's own words", async () => {
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();

    type(input(root), "Break");
    send(root)!.click();
    await tick();
    rust.last().handlers.onFailed?.("the provider refused the request");
    rust.last().settle();
    await tick();

    expect(root.textContent).toContain("the provider refused the request");
    expect(root.textContent).toContain("Error");
    dispose();
  });

  it("says why it cannot run, and sends the user to Settings → Agent", async () => {
    const { root, dispose } = mount(refusingHost("no-key", { hasKey: false }));
    await tick();

    // The panel says it before the user types, not after a failed attempt.
    expect(root.textContent).toContain("No OpenRouter key is saved");
    expect(send(root)!.disabled).toBe(true);

    const settings = [...root.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Settings"),
    )!;
    settings.click();
    expect(settingsTabRequest()).toBe("agent");
    dispose();
  });

  it("reports a refusal that only appears when a run is attempted", async () => {
    const { root, dispose } = mount(refusingHost("busy"));
    await tick();

    // No notice yet: the state looked fine.
    expect(root.textContent).not.toContain("already running");

    type(input(root), "Another");
    send(root)!.click();
    await tick();

    expect(root.textContent).toContain("already running");
    dispose();
  });

  it("stops saying there is no key as soon as one is saved, without being reopened", async () => {
    // The flow this exists for: the panel says "no key", the user clicks through to
    // Settings → Agent, pastes a key, and the panel is still open behind the dialog.
    const { root, dispose } = mount(refusingHost("no-key", { hasKey: false }));
    await tick();
    expect(root.textContent).toContain("No OpenRouter key is saved");
    expect(send(root)!.disabled).toBe(true);

    // What the real host does when `agent_secret_set` answers (src/agent/state.ts).
    publishAgentState({
      enabled: true,
      hasKey: true,
      model: "openrouter/auto",
      keySource: "store",
      backend: "os-vault",
      keyHint: "sk-o…cdef",
    });
    await tick();

    expect(root.textContent).not.toContain("No OpenRouter key is saved");
    type(input(root), "Now it works");
    expect(send(root)!.disabled).toBe(false);
    dispose();
  });

  it("says exactly what the agent can and cannot do", async () => {
    // Honesty is the feature here: it *can* read the graph now (search, pages, blocks,
    // journals) and still cannot change anything. Both halves have to be said, or the
    // user either expects a search that is not there or a write that is not there.
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();

    expect(root.textContent).toContain("It can read your notes");
    expect(root.textContent).toContain("cannot change anything yet");
    expect(root.textContent).not.toContain("no tools yet");
    expect(root.textContent).toContain("Nothing here yet");
    dispose();
  });

  it("shows a graph read while it runs, and how it ended", async () => {
    // The user watches the agent work: a run that reads four pages should look like
    // four reads, not like a long silence.
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();
    type(input(root), "what is on the Notes page?");
    send(root)!.click();
    await tick();

    rust.last().handlers.onEvent?.({ type: "tool-started", toolName: "read_page", toolCallId: "t1" });
    await tick();
    const running = root.querySelector('[data-agent-block="tool"]');
    expect(running).not.toBeNull();
    expect(running!.getAttribute("data-agent-tool")).toBe("running");
    expect(running!.textContent).toContain("Read page");

    rust.last().handlers.onEvent?.({
      type: "tool-finished",
      toolName: "read_page",
      toolCallId: "t1",
      isError: false,
    });
    await tick();
    expect(root.querySelector('[data-agent-block="tool"]')!.getAttribute("data-agent-tool")).toBe("ok");

    rust.last().handlers.onDone?.({ status: "completed", outputText: "It says hello.", usage: null });
    await tick();
    dispose();
  });

  it("labels a refused read from the catalog, and shows a graph error as itself", async () => {
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();
    type(input(root), "delete the Notes page");
    send(root)!.click();
    await tick();

    // A refusal: the row says why, in the user's language, from the reason the page
    // reported — never by parsing the sentence the model read.
    rust.last().handlers.onEvent?.({ type: "tool-started", toolName: "read_page", toolCallId: "t1" });
    rust.last().handlers.onEvent?.({
      type: "tool-finished",
      toolName: "read_page",
      toolCallId: "t1",
      isError: true,
      reason: "plan-is-read-only",
      error: "`page.delete` changes the graph, and this conversation is in Plan mode.",
    });
    await tick();
    const refused = root.querySelector('[data-agent-block="tool"]')!;
    expect(refused.getAttribute("data-agent-tool")).toBe("error");
    expect(refused.textContent).toContain("Plan mode: changes are not allowed");

    // A graph failure with no reason of its own: the text the model was handed is what
    // the user sees, because inventing a label for it would say less.
    rust.last().handlers.onEvent?.({ type: "tool-started", toolName: "read_page", toolCallId: "t2" });
    rust.last().handlers.onEvent?.({
      type: "tool-finished",
      toolName: "read_page",
      toolCallId: "t2",
      isError: true,
      reason: "verb-failed",
      error: "not-found: no page named Notes",
    });
    await tick();
    const rows = root.querySelectorAll('[data-agent-block="tool"]');
    expect(rows).toHaveLength(2);
    expect(rows[1].getAttribute("data-agent-tool")).toBe("error");
    expect(rows[1].textContent).toContain("The graph refused the read");
    dispose();
  });

  it("puts a write to the user before it runs, and answers with the decision", async () => {
    // A write is the one thing the panel must not let past silently: the loop is blocked
    // until the user answers, so this card is the whole of the safety here.
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();
    type(input(root), "add a line to today's journal");
    send(root)!.click();
    await tick();

    rust.last().handlers.onApproval?.({
      toolCallId: "t1",
      toolName: "insert_blocks",
      input: { journal: "today", content: "bought milk" },
    });
    await tick();
    const card = root.querySelector<HTMLElement>("[data-agent-approval]")!;
    expect(card).not.toBeNull();
    expect(card.getAttribute("data-agent-approval-tool")).toBe("insert_blocks");
    // The tool's own name from the catalog, and the model's arguments as they will be
    // sent — the review surface shows the change, not a paraphrase of it.
    expect(card.textContent).toContain("Add blocks");
    expect(card.textContent).toContain("journal");
    expect(card.textContent).toContain("bought milk");
    expect(card.textContent).toContain("Nothing is written until you approve.");

    // Denying answers the loop and takes the card away.
    click(root, ".agent-approval-dismiss");
    await tick();
    expect(rust.decisions).toEqual([["t1", false]]);
    expect(root.querySelector("[data-agent-approval]")).toBeNull();

    // Approving the next one says so, and the card goes the same way — a card left on
    // screen after a click would look like a decision that did nothing.
    rust.last().handlers.onApproval?.({
      toolCallId: "t2",
      toolName: "edit_block",
      input: { handle: "3.1", text: "bought oat milk" },
    });
    await tick();
    click(root, ".agent-approval-approve");
    await tick();
    expect(rust.decisions).toEqual([
      ["t1", false],
      ["t2", true],
    ]);
    expect(root.querySelector("[data-agent-approval]")).toBeNull();

    rust.last().handlers.onDone?.({ status: "completed", outputText: "Done.", usage: null });
    await tick();
    dispose();
  });

  it("warns on the changes that surprise, and clears the card when the task ends", async () => {
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();
    type(input(root), "rename the Projects page");
    send(root)!.click();
    await tick();

    rust.last().handlers.onApproval?.({
      toolCallId: "t1",
      toolName: "rename_page",
      input: { old: "Projects", new: "Projects 2026" },
    });
    await tick();
    const card = root.querySelector<HTMLElement>("[data-agent-approval]")!;
    expect(card.textContent).toContain("Rename page");
    // The one thing a rename cannot promise: the task's undo does not cover it.
    expect(card.textContent).toContain("cannot be undone");

    // A task that ends answers whatever it was waiting on, so the card must go: a stale
    // card would invite a click that decides nothing.
    rust.last().handlers.onDone?.({ status: "completed", outputText: "", usage: null });
    await tick();
    expect(root.querySelector("[data-agent-approval]")).toBeNull();
    dispose();
  });

  it("offers to undo the task once it has a run, and reports the outcome", async () => {
    // Undo is a control, not a nicety: the agent writes the user's real notes, so a task
    // has to be one thing to take back. The bar appears only once there is a run — a task
    // that only read, or a graph that is not a work tree, has nothing to undo.
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();
    type(input(root), "add a line to today's journal");
    send(root)!.click();
    await tick();
    expect(root.querySelector("[data-agent-run]")).toBeNull();

    rust.last().handlers.onRun?.("run-7");
    await tick();
    const bar = root.querySelector<HTMLElement>("[data-agent-run]")!;
    expect(bar).not.toBeNull();
    expect(bar.textContent).toContain("Undo this task");

    click(root, "[data-agent-revert]");
    await tick();
    expect(rust.reverted).toEqual(["run-7"]);
    // The bar goes: there is nothing left to undo, and the transcript says so.
    expect(root.querySelector("[data-agent-run]")).toBeNull();
    expect(root.textContent).toContain("Undid this task's changes.");

    rust.last().handlers.onDone?.({ status: "completed", outputText: "", usage: null });
    await tick();
    dispose();
  });

  it("shows no undo bar when the graph has no runs to revert", async () => {
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();
    type(input(root), "add a line to today's journal");
    send(root)!.click();
    await tick();

    // `run.begin` refused: the write still went through, and the panel says nothing
    // about undo rather than offering a button that cannot work.
    rust.last().handlers.onRun?.(null);
    await tick();
    expect(root.querySelector("[data-agent-run]")).toBeNull();

    rust.last().handlers.onDone?.({ status: "completed", outputText: "", usage: null });
    await tick();
    dispose();
  });

  it("shows the context as a bar, and reads the account's spend only when asked", async () => {
    // Two halves of the same question ("how much am I using?"): the bar is this
    // conversation's context, and the spend line is OpenRouter's own accounting —
    // which is a request, so the panel does not make it on its own.
    const rust = drivingHost({}, {
      spend: { totalCredits: 20, totalUsage: 3.5, limitRemaining: 6.25, isFreeTier: false },
    });
    const { root, dispose } = mount(rust.host);
    await tick();

    // A model with a known context window, and one turn of usage: that is what makes
    // a percentage possible at all.
    click(root, "[data-agent-model]");
    click(root, '[data-agent-model-option="anthropic/claude-sonnet-4.5"]');
    await tick();
    type(input(root), "What is a block?");
    send(root)!.click();
    await tick();
    rust.last().handlers.onDone?.({
      status: "completed",
      outputText: "A block.",
      usage: { inputTokens: 1200, outputTokens: 40, totalCost: 0.003 },
    });
    rust.last().settle();
    await tick();

    const bar = root.querySelector<HTMLElement>("[data-agent-meter-bar]");
    expect(bar).not.toBeNull();
    expect(bar!.getAttribute("role")).toBe("progressbar");
    expect(bar!.getAttribute("aria-valuenow")).toBe("1"); // 1200 of 200000, rounded up
    expect(root.querySelector("[data-agent-meter-fill]")).not.toBeNull();

    // Nothing was fetched yet, and nothing shown: the figure costs a request.
    expect(rust.spendReads()).toBe(0);
    expect(root.querySelector("[data-agent-spend]")).toBeNull();

    click(root, "[data-agent-spend-check]");
    await tick();
    expect(rust.spendReads()).toBe(1);
    const spend = root.querySelector("[data-agent-spend]")!;
    // The provider's figures, each in its own sentence: bought/spent, and what is left.
    expect(spend.textContent).toContain("$3.50 of $20.00 credits spent");
    expect(spend.textContent).toContain("$6.25 left on this key");
    dispose();
  });

  it("says why the account could not be read instead of showing zero", async () => {
    const rust = drivingHost({}, { spend: { error: "No OpenRouter key is saved" } });
    const { root, dispose } = mount(rust.host);
    await tick();

    click(root, "[data-agent-spend-check]");
    await tick();
    expect(root.querySelector("[data-agent-spend]")).toBeNull();
    // The sentence is Rust's (there is no catalog message for a provider refusal), and
    // it is shown as itself rather than turned into "$0 spent".
    expect(root.querySelector("[data-agent-spend-error]")!.textContent).toContain(
      "No OpenRouter key is saved",
    );
    dispose();
  });

  it("hydrates a previous window's conversations and writes a new turn", async () => {
    // Durable history: the panel opens on what was said before, and a new turn reaches
    // the file. Both halves matter — a chat that forgets a reload is the thing this
    // slice exists to fix (src/agent/history.ts).
    const rust = drivingHost({}, { history: { v: 1, conversations: [storedConversation()] } });
    const { root, dispose } = mount(rust.host);
    await vi.waitFor(() => expect(root.textContent).toContain("what is a block?"));
    // Hydrating is not a change: nothing was written just by opening.
    expect(rust.historyWrites()).toHaveLength(0);

    type(input(root), "and a page?");
    send(root)!.click();
    await tick();
    rust.last().handlers.onEvent?.({ type: "assistant-text-delta", text: "A named block." });
    rust.last().handlers.onDone?.({
      status: "completed",
      outputText: "A named block.",
      usage: null,
    });
    rust.last().settle();
    await tick();

    // Closing the panel flushes, so nothing sits in a debounce timer.
    dispose();
    await vi.waitFor(() => expect(rust.historyWrites()).toHaveLength(1));
    const written = rust.historyWrites()[0];
    expect(written.v).toBe(1);
    // The restored conversation is the same one, extended — not a second conversation
    // beside a forgotten first one.
    expect(written.conversations).toHaveLength(1);
    const row = written.conversations[0] as { id: string; mode: string; blocks: unknown[] };
    expect(row.id).toBe("conv-old");
    expect(row.mode).toBe("plan");
    expect(JSON.stringify(row.blocks)).toContain("and a page?");
  });

  it("starts in the remembered mode and applies a switch to the next message", async () => {
    const rust = drivingHost({}, { mode: "plan" });
    const { root } = mount(rust.host);
    await tick();

    // The stored preference is what a new conversation starts on.
    expect(root.querySelector('[data-agent-mode="plan"]')!.getAttribute("aria-pressed")).toBe("true");

    type(input(root), "What would you change?");
    send(root)!.click();
    await tick();
    expect(rust.last().options.mode).toBe("plan");
    rust.last().settle();
    await tick();

    // Switching to Act applies from the next message, and is remembered device-wide.
    click(root, '[data-agent-mode="act"]');
    await tick();
    expect(rust.modes).toEqual(["act"]);
    type(input(root), "Do it");
    send(root)!.click();
    await tick();
    expect(rust.last().options.mode).toBe("act");
  });

  it("keeps conversations in a history list, switching between them", async () => {
    const rust = drivingHost();
    const { root } = mount(rust.host);
    await tick();

    type(input(root), "first conversation");
    send(root)!.click();
    await tick();
    rust.last().settle();
    await tick();

    // A new conversation, then back to the first: the transcript is still there.
    click(root, "[data-agent-new]");
    await tick();
    expect(root.textContent).not.toContain("first conversation");
    type(input(root), "second conversation");
    send(root)!.click();
    await tick();
    rust.last().settle();
    await tick();

    click(root, "[data-agent-history-toggle]");
    await tick();
    const rows = [...root.querySelectorAll("[data-agent-history-item]")];
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("second conversation");
    expect(rows[1].textContent).toContain("first conversation");

    (rows[1] as HTMLElement).click();
    await tick();
    expect(root.textContent).toContain("first conversation");
    expect(root.textContent).not.toContain("second conversation");

    // Deleting one leaves the other.
    click(root, "[data-agent-history-toggle]");
    await tick();
    click(root, `[data-agent-history-delete="${rows[1].getAttribute("data-agent-history-item")}"]`);
    await tick();
    expect(root.querySelectorAll("[data-agent-history-item]")).toHaveLength(1);
  });

  it("changes the model from the picker, keeping the conversation", async () => {
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();

    type(input(root), "hello");
    send(root)!.click();
    await tick();
    rust.last().settle();
    await tick();

    click(root, "[data-agent-model]");
    await tick();
    // The catalogue the panel fetched is what the picker lists.
    expect(root.querySelectorAll("[data-agent-model-option]").length).toBeGreaterThanOrEqual(3);
    click(root, '[data-agent-model-option="anthropic/claude-sonnet-4.5"]');
    await tick();

    expect(root.querySelector("[data-agent-model]")!.textContent).toContain(
      "anthropic/claude-sonnet-4.5",
    );
    type(input(root), "again");
    send(root)!.click();
    await tick();
    expect(rust.last().options.model).toBe("anthropic/claude-sonnet-4.5");
    // The same conversation continued: the first message is still in the transcript.
    expect(root.textContent).toContain("hello");
    dispose();
  });

  it("keeps a typed model id usable when the catalogue cannot be read", async () => {
    const rust = drivingHost({}, { catalogue: null });
    const { root, dispose } = mount(rust.host);
    await tick();

    click(root, "[data-agent-model]");
    await tick();
    expect(root.querySelector("[data-agent-model-option]")).toBeNull();
    const search = root.querySelector<HTMLInputElement>("[data-agent-model-search]")!;
    search.value = "vendor/model-x";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();

    click(root, '[data-agent-model-option="vendor/model-x"]');
    await tick();
    type(input(root), "hello");
    send(root)!.click();
    await tick();
    expect(rust.last().options.model).toBe("vendor/model-x");
    dispose();
  });

  it("attaches a dropped text file and sends its contents", async () => {
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();

    dropFiles(root, [new File(["# Notes"], "notes.md", { type: "text/markdown" })]);
    await tick();
    await tick();
    expect(root.querySelector("[data-agent-attachment]")!.getAttribute("data-agent-attachment")).toBe(
      "notes.md",
    );

    type(input(root), "summarise this");
    send(root)!.click();
    await tick();
    expect(rust.last().options.attachments).toHaveLength(1);
    expect(rust.last().options.attachments?.[0]).toMatchObject({
      name: "notes.md",
      kind: "text",
      data: "# Notes",
    });
    // The attachment is cleared from the composer once it has been sent.
    expect(root.querySelector("[data-agent-attachment]")).toBeNull();
    dispose();
  });

  it("refuses a file it cannot send, and says why", async () => {
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();

    dropFiles(root, [new File(["PK"], "archive.zip", { type: "application/zip" })]);
    await tick();
    expect(root.querySelector("[data-agent-attach-refusal]")!.textContent).toContain(
      "Only images and text files",
    );
    expect(root.querySelector("[data-agent-attachment]")).toBeNull();
    dispose();
  });

  it("warns when an image is attached to a model that cannot see it", async () => {
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();

    click(root, "[data-agent-model]");
    await tick();
    click(root, '[data-agent-model-option="local/llama"]');
    await tick();

    dropFiles(root, [new File(["x"], "shot.png", { type: "image/png" })]);
    await tick();
    await tick();
    expect(root.querySelector("[data-agent-vision-warning]")).not.toBeNull();
    dispose();
  });

  it("compacts the conversation into a summary the transcript shows", async () => {
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();

    // Nothing to compact yet: the button is disabled, not an error.
    expect(root.querySelector<HTMLButtonElement>("[data-agent-compact]")!.disabled).toBe(true);

    type(input(root), "a long question");
    send(root)!.click();
    await tick();
    rust.last().handlers.onDone?.({
      status: "completed",
      outputText: "A long answer.",
      usage: null,
    });
    rust.last().settle();
    await tick();

    click(root, "[data-agent-compact]");
    await tick();
    expect(rust.lastCompaction().conversationId).toBe(rust.sends[0].conversationId);
    expect(rust.lastCompaction().model).toBe("openrouter/auto");
    // The summary streams, labelled as a compaction rather than as an answer.
    rust.lastCompaction().handlers.onEvent?.({ type: "compact-delta", text: "SUM" });
    await tick();
    expect(root.querySelector('[data-agent-block="compacting"]')!.textContent).toContain(
      "Compacting",
    );

    rust.lastCompaction().handlers.onCompacted?.("SUMMARY OF IT ALL");
    rust.lastCompaction().settle();
    await tick();
    // The transcript is replaced by the summary: that is what the model now knows.
    expect(root.querySelector('[data-agent-block="summary"]')!.textContent).toContain(
      "SUMMARY OF IT ALL",
    );
    expect(root.textContent).not.toContain("a long question");
    dispose();
  });

  it("says a compaction found nothing to do rather than pretending", async () => {
    const rust = drivingHost();
    const { root, dispose } = mount(rust.host);
    await tick();

    type(input(root), "hi");
    send(root)!.click();
    await tick();
    rust.last().handlers.onDone?.({ status: "completed", outputText: "hello", usage: null });
    rust.last().settle();
    await tick();

    click(root, "[data-agent-compact]");
    await tick();
    rust.lastCompaction().handlers.onCompacted?.("");
    rust.lastCompaction().settle();
    await tick();

    expect(root.textContent).toContain("nothing to compact");
    expect(root.querySelector('[data-agent-block="summary"]')).toBeNull();
    dispose();
  });
});

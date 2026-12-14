import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HISTORY_VERSION,
  flushHistory,
  historyRows,
  hydrateHistory,
  installHistoryOnce,
  parseRow,
  uninstallHistory,
  type StoredHistory,
} from "./history";
import {
  activeConversationId,
  appendBlock,
  conversations,
  resetConversations,
  startConversation,
} from "./conversations";

/** A port that keeps what it was handed, and can be told to fail. */
function fakePort(document: StoredHistory = { v: HISTORY_VERSION, conversations: [] }) {
  const writes: StoredHistory[] = [];
  let failure: Error | null = null;
  return {
    port: {
      load: async () => document,
      save: async (next: StoredHistory) => {
        if (failure) throw failure;
        writes.push(next);
        return { conversations: next.conversations.length, bytes: 0 };
      },
    },
    writes,
    fail: (error: Error | null) => {
      failure = error;
    },
  };
}

function stored(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    title: "a chat",
    createdAt: 1,
    updatedAt: 2,
    mode: "act",
    model: "openrouter/auto",
    contextLength: 200_000,
    blocks: [{ kind: "user", text: "hello" }],
    usage: { lastInputTokens: 10, inputTokens: 10, outputTokens: 2, cost: 0.001 },
    ...overrides,
  };
}

beforeEach(() => {
  uninstallHistory();
  resetConversations();
});

afterEach(() => {
  uninstallHistory();
  vi.useRealTimers();
});

describe("what a stored row is", () => {
  it("keeps the record and leaves the run out", () => {
    const conversation = startConversation("openrouter/auto", "plan", 200_000);
    appendBlock(conversation.id, { kind: "user", text: "hi" });
    // The transient half: a run this window has, and a reload will not.
    const [row] = historyRows();
    expect(Object.keys(row).sort()).toEqual(
      [
        "blocks",
        "contextLength",
        "createdAt",
        "id",
        "mode",
        "model",
        "title",
        "updatedAt",
        "usage",
      ].sort(),
    );
    expect(row).not.toHaveProperty("busy");
    expect(row).not.toHaveProperty("live");
    expect(row).not.toHaveProperty("pending");
    expect(row.mode).toBe("plan");
  });

  it("copies the blocks and the usage, so a later edit cannot rewrite what was stored", () => {
    const conversation = startConversation("openrouter/auto", "act", null);
    appendBlock(conversation.id, { kind: "user", text: "hi" });
    const [row] = historyRows();
    appendBlock(conversation.id, { kind: "assistant", text: "hello" });
    expect(row.blocks).toHaveLength(1);
    expect(row.usage.lastInputTokens).toBe(0);
  });

  it("rejects a row that cannot be a conversation, and repairs what it can", () => {
    expect(parseRow(null)).toBeNull();
    expect(parseRow("nonsense")).toBeNull();
    expect(parseRow({})).toBeNull();
    expect(parseRow(stored("c1", { model: 7 }))).toBeNull();
    // A mode this app does not have is refused rather than guessed.
    expect(parseRow(stored("c1", { mode: "yolo" }))).toBeNull();
    // Blocks that are not a list are refused: a transcript is the point of the row.
    expect(parseRow(stored("c1", { blocks: "no" }))).toBeNull();

    // Within a row that is a conversation, a bad *block* is dropped and the rest lives.
    const parsed = parseRow(
      stored("c1", {
        blocks: [
          { kind: "user", text: "kept" },
          { kind: "not-a-kind", text: "dropped" },
          "not a block",
        ],
        usage: { inputTokens: "nope" },
      }),
    );
    expect(parsed?.blocks).toEqual([{ kind: "user", text: "kept" }]);
    expect(parsed?.usage.inputTokens).toBe(0);
    // Unknown fields from a newer version are ignored, not fatal.
    expect(parseRow(stored("c1", { future: { shape: true } }))).not.toBeNull();
  });
});

describe("hydrating from the disk", () => {
  it("restores the conversations, drops what it cannot read, and opens the newest", async () => {
    const { port } = fakePort({
      v: HISTORY_VERSION,
      conversations: [stored("c1"), { nonsense: true }, stored("c2", { mode: "plan" })],
    });
    const result = await hydrateHistory(port);
    expect(result).toEqual({ restored: 2, dropped: 1 });
    expect(conversations().map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(activeConversationId()).toBe("c1");
    // A restored conversation has no run: nothing is busy, nothing is streaming.
    expect(conversations()[0].busy).toBe(false);
    expect(conversations()[0].live).toBeNull();
    expect(conversations()[0].pending).toEqual([]);
    expect(conversations()[0].refusal).toBeNull();
  });

  it("refuses a file from another version instead of half-reading it", async () => {
    const { port } = fakePort({ v: HISTORY_VERSION + 1, conversations: [stored("c1")] });
    await expect(hydrateHistory(port)).rejects.toThrow(/version/);
    expect(conversations()).toEqual([]);
  });

  it("restores nothing when the document is empty, and leaves the list alone", async () => {
    const { port } = fakePort();
    expect(await hydrateHistory(port)).toEqual({ restored: 0, dropped: 0 });
    expect(conversations()).toEqual([]);
  });
});

describe("keeping the file in step", () => {
  it("writes once after a burst of changes, and again for the one that arrives later", async () => {
    vi.useFakeTimers();
    const { port, writes } = fakePort();
    installHistoryOnce(port, { debounceMs: 500 });

    // A turn streams: many changes in a moment must not be many writes.
    const conversation = startConversation("openrouter/auto", "act", null);
    appendBlock(conversation.id, { kind: "user", text: "hi" });
    appendBlock(conversation.id, { kind: "assistant", text: "hello" });
    expect(writes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(600);
    expect(writes).toHaveLength(1);
    expect(writes[0].v).toBe(HISTORY_VERSION);
    expect((writes[0].conversations[0] as { title: string }).title).toBe("hi");

    appendBlock(conversation.id, { kind: "assistant", text: "more" });
    await vi.advanceTimersByTimeAsync(600);
    expect(writes).toHaveLength(2);
  });

  it("writes immediately on a flush, and stops when uninstalled", async () => {
    vi.useFakeTimers();
    const { port, writes } = fakePort();
    installHistoryOnce(port, { debounceMs: 500 });
    const conversation = startConversation("openrouter/auto", "act", null);
    appendBlock(conversation.id, { kind: "user", text: "hi" });

    await flushHistory();
    expect(writes).toHaveLength(1);

    uninstallHistory();
    appendBlock(conversation.id, { kind: "assistant", text: "hello" });
    await vi.advanceTimersByTimeAsync(600);
    expect(writes).toHaveLength(1);
  });

  it("installs once, and a failed write never disturbs the chat", async () => {
    vi.useFakeTimers();
    const first = fakePort();
    const second = fakePort();
    installHistoryOnce(first.port, { debounceMs: 500 });
    installHistoryOnce(second.port, { debounceMs: 500 });

    startConversation("openrouter/auto", "act", null);
    first.fail(new Error("the disk is full"));
    await vi.advanceTimersByTimeAsync(600);
    // The first port was the one installed, and its failure is swallowed (the panel's
    // log is where it shows up).
    expect(first.writes).toHaveLength(0);
    expect(second.writes).toHaveLength(0);
  });
});

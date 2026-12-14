import { afterEach, describe, expect, it } from "vitest";
import {
  MAX_CONVERSATIONS,
  activeConversation,
  activeConversationId,
  addPending,
  addUsage,
  appendBlock,
  appendLiveText,
  byId,
  contextFraction,
  conversations,
  deleteConversation,
  removePending,
  replaceWithSummary,
  resetConversations,
  selectConversation,
  setBusy,
  setMode,
  setModel,
  startConversation,
  takePending,
} from "./conversations";

afterEach(() => {
  resetConversations();
});

const file = (name: string) => ({
  id: `att-${name}`,
  name,
  kind: "text" as const,
  mediaType: "text/plain",
  data: "x",
  size: 1,
});

describe("the conversation store", () => {
  it("starts a conversation, makes it active, and names it from the first message", () => {
    const conversation = startConversation("openrouter/auto", "act");
    expect(activeConversationId()).toBe(conversation.id);
    expect(activeConversation()).toMatchObject({ mode: "act", model: "openrouter/auto" });
    // Unnamed until something is said: the history list has nothing to show yet.
    expect(conversation.title).toBe("");

    appendBlock(conversation.id, { kind: "assistant", text: "hello" });
    expect(byId(conversation.id)!.title).toBe("");
    appendBlock(conversation.id, { kind: "user", text: "  What   is a block?  " });
    // The first thing the *user* said names it, with the whitespace collapsed.
    expect(byId(conversation.id)!.title).toBe("What is a block?");
  });

  it("keeps the finished transcript and the streaming turn apart", () => {
    const conversation = startConversation("openrouter/auto", "act");
    appendLiveText(conversation.id, "half ");
    appendLiveText(conversation.id, "a sentence");
    appendBlock(conversation.id, { kind: "assistant", text: "half a sentence" });
    expect(byId(conversation.id)!.blocks).toHaveLength(1);
    expect(byId(conversation.id)!.live).toMatchObject({ text: "half a sentence" });
  });

  it("drops the oldest idle conversation once it is past the cap", () => {
    const first = startConversation("m", "act");
    for (let index = 1; index < MAX_CONVERSATIONS; index += 1) {
      startConversation("m", "act");
    }
    expect(conversations()).toHaveLength(MAX_CONVERSATIONS);
    // The oldest is evicted, and a busy one is never the victim.
    setBusy(first.id, true);
    startConversation("m", "act");
    expect(conversations()).toHaveLength(MAX_CONVERSATIONS);
    expect(byId(first.id)).toBeDefined();
  });

  it("switches between conversations and falls back to the newest on delete", () => {
    const first = startConversation("m", "act");
    const second = startConversation("m", "plan");
    expect(selectConversation(first.id)).toBe(true);
    expect(selectConversation("nope")).toBe(false);
    expect(activeConversationId()).toBe(first.id);

    deleteConversation(first.id);
    expect(byId(first.id)).toBeUndefined();
    expect(activeConversationId()).toBe(second.id);
    deleteConversation(second.id);
    expect(activeConversationId()).toBeNull();
  });

  it("applies a mode or model to one conversation only", () => {
    const first = startConversation("m", "act");
    const second = startConversation("m", "act");
    setMode(first.id, "plan");
    setModel(first.id, "anthropic/claude-sonnet-4.5", 200_000);
    expect(byId(first.id)).toMatchObject({
      mode: "plan",
      model: "anthropic/claude-sonnet-4.5",
      contextLength: 200_000,
    });
    expect(byId(second.id)).toMatchObject({
      mode: "act",
      model: "m",
      contextLength: null,
    });
  });

  it("takes the pending attachments once, leaving none behind", () => {
    const conversation = startConversation("m", "act");
    addPending(conversation.id, file("a.md"));
    addPending(conversation.id, file("b.md"));
    removePending(conversation.id, "att-a.md");
    expect(byId(conversation.id)!.pending.map((item) => item.id)).toEqual(["att-b.md"]);
    const taken = takePending(conversation.id);
    expect(taken.map((item) => item.id)).toEqual(["att-b.md"]);
    expect(byId(conversation.id)!.pending).toEqual([]);
  });

  it("sums what the conversation spent and measures the last turn", () => {
    const conversation = startConversation("m", "act", 100_000);
    expect(contextFraction(byId(conversation.id)!)).toBeNull();
    addUsage(conversation.id, { inputTokens: 10_000, outputTokens: 200, cost: 0.002 });
    addUsage(conversation.id, { inputTokens: 20_000, outputTokens: 100, cost: 0.004 });
    const stored = byId(conversation.id)!;
    // Totals accumulate; the meter measures the *last* turn, so a compaction shows.
    expect(stored.usage).toEqual({
      lastInputTokens: 20_000,
      inputTokens: 30_000,
      outputTokens: 300,
      cost: 0.006,
    });
    expect(contextFraction(stored)).toBeCloseTo(0.2);
    // Without a context window there is no fraction to show, not a guess.
    setModel(conversation.id, "unknown/model", null);
    expect(contextFraction(byId(conversation.id)!)).toBeNull();
  });

  it("replaces the transcript with a compaction summary", () => {
    const conversation = startConversation("m", "act");
    appendBlock(conversation.id, { kind: "user", text: "old question" });
    appendLiveText(conversation.id, "half an answer");
    replaceWithSummary(conversation.id, "the summary");
    expect(byId(conversation.id)!.blocks).toEqual([{ kind: "summary", text: "the summary" }]);
    expect(byId(conversation.id)!.live).toBeNull();
  });
});

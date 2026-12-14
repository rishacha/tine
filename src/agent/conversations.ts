// The window's conversations, and everything the panel renders from.
//
// Why this is module state rather than component state: the panel unmounts when it
// is closed (`App.tsx` renders it inside a `<Show>`), so a transcript held in the
// component would vanish on close — and a chat that forgets what you just said
// because you looked away is worse than no chat. Living here, the transcript, the
// mode and the chosen model survive closing and reopening the panel for the life of
// the window.
//
// What is deliberately *not* here: the SDK's own transcript. The worker keeps one
// runtime per conversation (src/agent/runtime/loop.ts) and that is the copy the
// model sees; this is the display copy, plus the little state the panel decides
// with. Slice 3 makes both durable (`.plans/agent/06-phases.md`); until then
// history is per-window and a reload starts over, which the History list says.
//
// The list is capped: a window that has opened twelve conversations drops the
// oldest idle one, so a long session cannot grow without bound.

import { createStore, produce } from "solid-js/store";
import type { AgentUnavailableReason } from "./host";
import type { AgentMode } from "./settings";

/** How many conversations a window keeps. */
export const MAX_CONVERSATIONS = 12;

/** A file (or pasted image) attached to a message. */
export interface Attachment {
  /** Identifies the chip, so removing one survives a re-render. */
  id: string;
  name: string;
  /** `image` carries a data URL in `data`; `text` carries the file's text. */
  kind: "image" | "text";
  /** The browser's guess at the MIME type, kept for the provider request. */
  mediaType: string;
  data: string;
  /** Bytes, to show a size on the chip. */
  size: number;
}

/** One finished line of a conversation. */
export interface AgentBlock {
  kind: "user" | "assistant" | "reasoning" | "note" | "error" | "summary" | "tool";
  text: string;
  /** What came with a user message. Images keep their data URL so a thumbnail
   *  survives a re-render; the model already has the real parts. */
  files?: { name: string; kind: "image" | "text"; data?: string }[];
  /** On a `tool` row: which call it is and how it ended, so `finishTool` can find the
   *  row the loop reported starting (the SDK reports the two as separate events). */
  tool?: { id: string; outcome: "running" | "ok" | "error"; reason?: string; detail?: string };
}

/** The in-flight turn: two growing strings, so a delta never copies the transcript. */
export interface LiveTurn {
  text: string;
  reasoning: string;
}

/** What this conversation has spent, summed over its turns. */
export interface ConversationUsage {
  /** Tokens the *last* turn sent. This is what the context meter measures: after a
   *  compaction it drops, which is the point of a compaction. */
  lastInputTokens: number;
  inputTokens: number;
  outputTokens: number;
  /** USD, from the provider's own accounting; 0 when it reported none. */
  cost: number;
}

/** One conversation. */
export interface Conversation {
  /** Stable across a reload: a durable row (src/agent/history.ts) is addressed by it. */
  id: string;
  /** Empty until the first message, which becomes the title. */
  title: string;
  createdAt: number;
  /** When the record last changed. Persisted, because a merge between two devices
   *  needs it; `edit` keeps it, and the two mutators that bypass `edit` set it too. */
  updatedAt: number;
  mode: AgentMode;
  model: string;
  /** The chosen model's context window, when the catalogue knew it. Absent means
   *  the meter shows tokens without a fraction. */
  contextLength: number | null;
  blocks: AgentBlock[];
  live: LiveTurn | null;
  busy: boolean;
  /** A compaction is running (its own turn, not a user message). */
  compacting: boolean;
  usage: ConversationUsage;
  /** Files selected but not yet sent. */
  pending: Attachment[];
  /** The refusal a *run* hit, which the feature state cannot express. */
  refusal: AgentUnavailableReason | null;
}

interface AgentStore {
  /** Newest first, which is the order the History list shows. */
  conversations: Conversation[];
  activeId: string | null;
}

const [store, setStore] = createStore<AgentStore>({ conversations: [], activeId: null });

/** Every conversation, newest first. */
export const conversations = (): Conversation[] => store.conversations;
/** The id of the conversation the panel is showing, if any. */
export const activeConversationId = (): string | null => store.activeId;
/** The conversation the panel is showing. */
export const activeConversation = (): Conversation | undefined =>
  store.conversations.find((conversation) => conversation.id === store.activeId);

let seq = 0;

let changed: (() => void) | null = null;

/**
 * Install (or clear) the change hook — one owner, `src/agent/history.ts`.
 *
 * A *notification*, not a callback with an opinion: the store stays the only writer of
 * conversations, and the hook's owner decides when the list reaches the disk (it
 * debounces, because a streaming turn changes the list many times a second).
 */
export function onConversationsChanged(hook: (() => void) | null): void {
  changed = hook;
}

/** Apply one change to one conversation, in place (Solid's `produce` gives the
 *  update per-path granularity: a streaming delta touches only `live`). */
function edit(id: string, recipe: (conversation: Conversation) => void): void {
  setStore(
    produce((draft) => {
      const conversation = draft.conversations.find((item) => item.id === id);
      if (!conversation) return;
      recipe(conversation);
      // The record's own time, which is what a durable copy and a later merge need;
      // the streaming path sets it too, and the debounced writer folds the churn in.
      conversation.updatedAt = Date.now();
    }),
  );
  changed?.();
}

function blank(
  id: string,
  model: string,
  mode: AgentMode,
  contextLength: number | null,
): Conversation {
  return {
    id,
    title: "",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    mode,
    model,
    contextLength,
    blocks: [],
    live: null,
    busy: false,
    compacting: false,
    usage: { lastInputTokens: 0, inputTokens: 0, outputTokens: 0, cost: 0 },
    pending: [],
    refusal: null,
  };
}

/**
 * Start a conversation, make it the active one, and return it.
 *
 * Past the cap the oldest *idle* conversation is dropped — never the active one,
 * and never one that is running: dropping a run would lose a model call the user is
 * paying for, and the panel would keep rendering a transcript that no longer has a
 * model behind it. A window whose every conversation is busy keeps them all:
 * correctness beats the cap, and the cap is a memory guard, not a policy.
 */
export function startConversation(
  model: string,
  mode: AgentMode,
  contextLength: number | null = null,
): Conversation {
  const conversation = blank(`conv-${++seq}`, model, mode, contextLength);
  setStore(
    produce((draft) => {
      draft.conversations.unshift(conversation);
      if (draft.conversations.length > MAX_CONVERSATIONS) {
        const index = draft.conversations.findIndex(
          (item) => item.id !== conversation.id && !item.busy && !item.compacting,
        );
        if (index >= 0) draft.conversations.splice(index, 1);
      }
      draft.activeId = conversation.id;
    }),
  );
  changed?.();
  return conversation;
}

/** Show another conversation. `false` when the id names nothing. */
export function selectConversation(id: string): boolean {
  if (!store.conversations.some((conversation) => conversation.id === id)) return false;
  setStore("activeId", id);
  return true;
}

/** Drop a conversation. The active one gives way to the newest that remains. */
export function deleteConversation(id: string): void {
  setStore(
    produce((draft) => {
      const index = draft.conversations.findIndex((item) => item.id === id);
      if (index < 0) return;
      draft.conversations.splice(index, 1);
      if (draft.activeId === id) draft.activeId = draft.conversations[0]?.id ?? null;
    }),
  );
  changed?.();
}

/** The last part of a conversation: the record without this window's run. */
export type RestoredConversation = Omit<
  Conversation,
  "live" | "busy" | "compacting" | "pending" | "refusal"
>;

/**
 * Replace the list with conversations read from durable history (`history.ts`).
 *
 * The row holds no run, so the transient half is defaulted here: a reload restores what
 * was *said*, not a run this window never had. The newest row becomes active, so the
 * panel opens on the last conversation rather than on an empty surface. This is not a
 * change (hydration is not an edit), so the change hook is deliberately not notified.
 */
export function restoreConversations(rows: RestoredConversation[]): void {
  setStore(
    produce((draft) => {
      draft.conversations = rows.map((row) => ({
        ...row,
        live: null,
        busy: false,
        compacting: false,
        pending: [],
        refusal: null,
      }));
      draft.activeId = rows[0]?.id ?? null;
    }),
  );
}

/** Forget everything. Used by tests, and by a graph switch once the store is
 *  graph-scoped. */
export function resetConversations(): void {
  setStore({ conversations: [], activeId: null });
  changed?.();
}

/** Add a finished line. The first user message names the conversation. */
export function appendBlock(id: string, block: AgentBlock): void {
  edit(id, (conversation) => {
    conversation.blocks.push(block);
    if (!conversation.title && block.kind === "user") {
      conversation.title = block.text.replace(/\s+/g, " ").trim().slice(0, 80);
    }
  });
}

/** Replace the transcript with a compaction summary: what the model now knows. */
export function replaceWithSummary(id: string, summary: string): void {
  edit(id, (conversation) => {
    conversation.blocks = [{ kind: "summary", text: summary }];
    conversation.live = null;
  });
}

/** One conversation by id, without going through the active one. */
export function byId(id: string): Conversation | undefined {
  return store.conversations.find((conversation) => conversation.id === id);
}

export function setLive(id: string, live: LiveTurn | null): void {
  edit(id, (conversation) => {
    conversation.live = live;
  });
}

/** Grow the in-flight turn. Two setters rather than one object: a text delta must
 *  not rebuild the reasoning string it is not touching. */
export function appendLiveText(id: string, text: string): void {
  edit(id, (conversation) => {
    const live = conversation.live ?? { text: "", reasoning: "" };
    conversation.live = { text: live.text + text, reasoning: live.reasoning };
  });
}

export function appendLiveReasoning(id: string, text: string): void {
  edit(id, (conversation) => {
    const live = conversation.live ?? { text: "", reasoning: "" };
    conversation.live = { text: live.text, reasoning: live.reasoning + text };
  });
}

export function setBusy(id: string, busy: boolean): void {
  edit(id, (conversation) => {
    conversation.busy = busy;
  });
}

export function setCompacting(id: string, compacting: boolean): void {
  edit(id, (conversation) => {
    conversation.compacting = compacting;
  });
}

export function setMode(id: string, mode: AgentMode): void {
  edit(id, (conversation) => {
    conversation.mode = mode;
  });
}

export function setModel(id: string, model: string, contextLength: number | null): void {
  edit(id, (conversation) => {
    conversation.model = model;
    conversation.contextLength = contextLength;
  });
}

export function setRefusal(id: string, refusal: AgentUnavailableReason | null): void {
  edit(id, (conversation) => {
    conversation.refusal = refusal;
  });
}

/**
 * A tool call the loop has started.
 *
 * The transcript shows it as it happens: a run that reads four pages should look like
 * four reads, not like a long silence. `label` is already translated by the panel (the
 * store holds no catalog), and `tool.id` is the SDK's call id so the finish can find it.
 */
export function startTool(id: string, toolCallId: string, label: string): void {
  edit(id, (conversation) => {
    conversation.blocks.push({
      kind: "tool",
      text: label,
      tool: { id: toolCallId, outcome: "running" },
    });
  });
}

/** Record how a tool call ended. A call whose row is gone (a compaction replaced the
 *  transcript) is dropped: there is nothing truthful left to update.
 *
 *  `reason` is the machine reason (`plan-is-read-only`), which the row labels from the
 *  catalog; `detail` is the text the model was handed, shown when the reason has no
 *  label (the graph's own `not-found`, a transport failure). */
export function finishTool(
  id: string,
  toolCallId: string,
  outcome: "ok" | "error",
  reason?: string,
  detail?: string,
): void {
  edit(id, (conversation) => {
    const row = conversation.blocks.find(
      (block) => block.kind === "tool" && block.tool?.id === toolCallId,
    );
    if (!row?.tool) return;
    row.tool = {
      id: toolCallId,
      outcome,
      ...(reason ? { reason } : {}),
      ...(detail ? { detail } : {}),
    };
  });
}

/** Add what a turn spent to the conversation's totals. */
export function addUsage(
  id: string,
  usage: { inputTokens?: number; outputTokens?: number; cost?: number },
): void {
  edit(id, (conversation) => {
    conversation.usage = {
      lastInputTokens: usage.inputTokens ?? conversation.usage.lastInputTokens,
      inputTokens: conversation.usage.inputTokens + (usage.inputTokens ?? 0),
      outputTokens: conversation.usage.outputTokens + (usage.outputTokens ?? 0),
      cost: conversation.usage.cost + (usage.cost ?? 0),
    };
  });
}

export function addPending(id: string, attachment: Attachment): void {
  edit(id, (conversation) => {
    conversation.pending.push(attachment);
  });
}

export function removePending(id: string, attachmentId: string): void {
  edit(id, (conversation) => {
    conversation.pending = conversation.pending.filter((item) => item.id !== attachmentId);
  });
}

export function clearPending(id: string): void {
  edit(id, (conversation) => {
    conversation.pending = [];
  });
}

/** Take the pending attachments, leaving none behind: what a send does. */
export function takePending(id: string): Attachment[] {
  const taken = byId(id)?.pending.slice() ?? [];
  clearPending(id);
  return taken;
}

/** The fraction of the context window the last turn used, for the meter. `null` when
 *  either side is unknown — a guess would be worse than a gap. */
export function contextFraction(conversation: Conversation): number | null {
  if (!conversation.contextLength || conversation.usage.lastInputTokens <= 0) return null;
  return Math.min(1, conversation.usage.lastInputTokens / conversation.contextLength);
}

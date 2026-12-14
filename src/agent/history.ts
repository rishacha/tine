// Durable conversation history: what survives a reload, and the seam sync will use.
//
// The panel owns the conversations (`conversations.ts`); this file owns **when the list
// reaches the disk** and **what a stored row is**. Rust owns the file, its version and
// its caps (`src-tauri/src/agent/history.rs`), so nothing here writes anything.
//
// Why a debounce: a streaming turn changes the list many times a second, and a file
// write per token would be absurd. A change schedules one write; a later change
// re-schedules it; `flush` writes immediately, which is what closing the panel does.
//
// What is *not* stored: `live` (the streaming text), `busy`, `compacting`, `pending`
// and `refusal`. Those describe a run this window has, and a reload has no run — a
// restored `busy: true` would be a conversation nothing is running behind. Storing what
// was *said* is the whole point; inventing a live run is not.

import { dbg } from "../debug";
import {
  conversations,
  onConversationsChanged,
  restoreConversations,
  type AgentBlock,
} from "./conversations";
import type { AgentMode } from "./settings";

/** The document version this file writes. Rust refuses any other. */
export const HISTORY_VERSION = 1;

/** One conversation as it is stored: the record, without this window's transient run. */
export interface StoredConversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  mode: AgentMode;
  model: string;
  contextLength: number | null;
  blocks: AgentBlock[];
  usage: { lastInputTokens: number; inputTokens: number; outputTokens: number; cost: number };
}

/** A document, as Rust reads and writes it. */
export interface StoredHistory {
  v: number;
  conversations: unknown[];
}

/** The current list as stored rows, newest first (the order the list is kept in). */
export function historyRows(): StoredConversation[] {
  return conversations().map((conversation) => ({
    id: conversation.id,
    title: conversation.title,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    mode: conversation.mode,
    model: conversation.model,
    contextLength: conversation.contextLength,
    // A copy, so a later mutation of the live list cannot change what was written.
    blocks: conversation.blocks.map((block) => ({ ...block })),
    usage: { ...conversation.usage },
  }));
}

const MODES: AgentMode[] = ["plan", "act"];
const BLOCK_KINDS = ["user", "assistant", "reasoning", "note", "error", "summary", "tool"];

function number(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/**
 * One stored row → a conversation, or `null` when it cannot be one.
 *
 * The file is on disk and a user may have edited it, so every field is checked: the
 * bad row is dropped (and counted) rather than trusted into the panel. Unknown fields
 * are ignored, which is what makes a newer version's extra data harmless.
 */
export function parseRow(row: unknown): StoredConversation | null {
  if (!row || typeof row !== "object") return null;
  const value = row as Record<string, unknown>;
  const id = text(value.id);
  const model = text(value.model);
  const mode = text(value.mode);
  if (!id || !model || !mode || !MODES.includes(mode as AgentMode)) return null;
  if (!Array.isArray(value.blocks)) return null;
  const blocks: AgentBlock[] = [];
  for (const candidate of value.blocks) {
    if (!candidate || typeof candidate !== "object") continue;
    const block = candidate as Record<string, unknown>;
    const kind = text(block.kind);
    if (!kind || !BLOCK_KINDS.includes(kind)) continue;
    blocks.push({
      kind: kind as AgentBlock["kind"],
      text: text(block.text) ?? "",
      ...(Array.isArray(block.files) ? { files: block.files as AgentBlock["files"] } : {}),
      ...(block.tool && typeof block.tool === "object" ? { tool: block.tool as AgentBlock["tool"] } : {}),
    });
  }
  const usage = (value.usage ?? {}) as Record<string, unknown>;
  return {
    id,
    title: text(value.title) ?? "",
    createdAt: number(value.createdAt, Date.now()),
    updatedAt: number(value.updatedAt, Date.now()),
    mode: mode as AgentMode,
    model,
    contextLength: typeof value.contextLength === "number" ? value.contextLength : null,
    blocks,
    usage: {
      lastInputTokens: number(usage.lastInputTokens, 0),
      inputTokens: number(usage.inputTokens, 0),
      outputTokens: number(usage.outputTokens, 0),
      cost: number(usage.cost, 0),
    },
  };
}

/** Where the document comes from and goes: Rust in the app, a fake in a test. */
export interface HistoryPort {
  load: () => Promise<StoredHistory>;
  save: (document: StoredHistory) => Promise<unknown>;
}

/**
 * Read the disk and restore the conversations it holds.
 *
 * A row that is not a conversation is dropped, not trusted: the file is a user-editable
 * text file, and a half-parsed transcript in the panel would be worse than a missing
 * one. The count of drops is answered so the caller can log it.
 */
export async function hydrateHistory(
  port: HistoryPort,
): Promise<{ restored: number; dropped: number }> {
  const document = await port.load();
  if (document?.v !== HISTORY_VERSION) {
    throw new Error(
      `the history file is version ${String(document?.v)}, this app writes ${HISTORY_VERSION}`,
    );
  }
  const rows: StoredConversation[] = [];
  let dropped = 0;
  for (const row of document.conversations ?? []) {
    const parsed = parseRow(row);
    if (parsed) rows.push(parsed);
    else dropped += 1;
  }
  if (rows.length) restoreConversations(rows);
  return { restored: rows.length, dropped };
}

let timer: ReturnType<typeof setTimeout> | null = null;
let saving = false;
let rewrites = false;
let installed: HistoryPort | null = null;

/** Write the list now, folding in a change that arrives while the write is in flight. */
async function writeHistory(port: HistoryPort): Promise<void> {
  if (saving) {
    // A change during a write is not lost: it re-writes once this one is done, so the
    // file always ends up holding the latest list.
    rewrites = true;
    return;
  }
  saving = true;
  rewrites = false;
  try {
    await port.save({ v: HISTORY_VERSION, conversations: historyRows() });
  } catch (error) {
    // A history that cannot be written is not worth interrupting a chat over; the log
    // line is where a read-only home directory or a full disk shows up.
    dbg(`agent: the history could not be saved: ${String(error)}`);
  } finally {
    saving = false;
    if (rewrites) await writeHistory(port);
  }
}

/**
 * Keep the conversation list in step with the disk, and restore what is already there.
 *
 * Installed **once per window**, by the panel's first mount: the panel can be closed
 * while a run continues, and a transcript that stopped being saved when the surface was
 * hidden would be lost for the wrong reason.
 */
export function installHistoryOnce(port: HistoryPort, options: { debounceMs?: number } = {}): void {
  if (installed) return;
  installed = port;
  const debounceMs = options.debounceMs ?? 800;
  onConversationsChanged(() => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void writeHistory(port);
    }, debounceMs);
  });
  void hydrateHistory(port).catch((error) => {
    // An unreadable history is reported where a developer looks, and the conversation
    // starts empty rather than refusing to open: the panel must still work.
    dbg(`agent: the history could not be read: ${String(error)}`);
  });
}

/** Write now. The panel calls this when it closes, so nothing sits in a timer. */
export async function flushHistory(): Promise<void> {
  if (!installed) return;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  await writeHistory(installed);
}

/** Stop persisting, and forget the install. **Tests only**: a window keeps its history
 *  for its whole life. */
export function uninstallHistory(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  installed = null;
  onConversationsChanged(null);
}


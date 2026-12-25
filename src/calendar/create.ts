import { appendToJournalDay } from "../document";
import type { Slot } from "./drag";
import { dayPageTitle, localIsoOf, minutesToTimeText, type DayKey } from "./dates";

/** The kinds quick-create offers (§6.4): the plan's list minus "from template", which
 *  belongs to the §12 template system and is not built yet — a kind that silently created
 *  an untemplated block would be worse than one that is not offered. */
export type QuickCreateKind = "task" | "event" | "expense" | "workout" | "metric";

export const QUICK_CREATE_KINDS: readonly QuickCreateKind[] = ["task", "event", "expense", "workout", "metric"];

const TAG_OF: Record<QuickCreateKind, string | null> = {
  task: null,
  event: "Event",
  expense: "Expense",
  workout: "Workout",
  metric: "BodyMetric",
};

/** A title as a note may hold it: one line, no leading list marker of its own (the outline
 *  adds it), and never only whitespace. Null when nothing usable is left. */
export function cleanTitle(title: string): string | null {
  const cleaned = title.replace(/\s+/g, " ").replace(/^[-*+#>\s]+/, "").trim();
  return cleaned.length > 0 ? cleaned : null;
}

/** The block quick-create writes for a title, kind and slot.
 *
 *  One shape for every kind: the outline bullet, the tag that files it, and `at::` — the
 *  record's own timestamp, which is what the calendar reads back (ADR 0088). A slot in the
 *  all-day band writes a bare date (an all-day item, §6.9); a slot on an hour line writes
 *  the clock time. No other property is invented: an amount or a metric value is the user's
 *  to record, and a made-up one would be data the note never claimed. */
export function quickCreateMarkdown(title: string, kind: QuickCreateKind, day: DayKey, minutes: number | null): string | null {
  const cleaned = cleanTitle(title);
  if (!cleaned) return null;
  const tag = TAG_OF[kind];
  const head = `${kind === "task" ? "TODO " : ""}${cleaned}${tag ? ` #${tag}` : ""}`;
  const timestamp = minutes === null ? localIsoOf(day) : `${localIsoOf(day)} ${minutesToTimeText(minutes)}`;
  return `- ${head}\n  at:: ${timestamp}\n`;
}

/** Create one block on the day's journal page, at the END of the day (never in the middle
 *  of a note the user is writing), through the document layer's single capture writer: the
 *  guarded path that loads — or synthesizes — the day, refuses a page whose file is held by
 *  another writer, and flushes once the block is in the store (§6.4). Returns whether a
 *  block was created; a read-only note or an empty title creates nothing. */
export async function createCalendarBlock(title: string, kind: QuickCreateKind, slot: Slot): Promise<boolean> {
  const markdown = quickCreateMarkdown(title, kind, slot.day, slot.minutes);
  if (!markdown) return false;
  let created = false;
  const written = await appendToJournalDay(dayPageTitle(slot.day), markdown, async () => true, () => {
    created = true;
  });
  return written && created;
}

/** The markdown for a click-to-type slot (ADR 0091): an EMPTY outline bullet plus the
 *  record's own `at::` timestamp — the block the user types their text into. No title is
 *  invented, and the timestamp is written as MARKDOWN (never a property write), the same
 *  shape quick-create uses. */
export function slotBlockMarkdown(day: DayKey, minutes: number | null): string {
  const timestamp = minutes === null ? localIsoOf(day) : `${localIsoOf(day)} ${minutesToTimeText(minutes)}`;
  return `- \n  at:: ${timestamp}\n`;
}

/** Create an EMPTY block at a slot — the click-to-type path (ADR 0091: "click a time slot,
 *  start editing"). Written through the same single capture writer quick-create uses, so no
 *  new write path. Returns the new block's id (so the caller focuses its editor), or null
 *  when the day's page refused the write. */
export async function createSlotBlock(slot: Slot): Promise<string | null> {
  const ids: string[] = [];
  const written = await appendToJournalDay(dayPageTitle(slot.day), slotBlockMarkdown(slot.day, slot.minutes), async () => true, (created) => ids.push(...created));
  return written && ids.length > 0 ? ids[0] : null;
}

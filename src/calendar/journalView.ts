import { createSignal } from "solid-js";
import { graphScopedSignal } from "../binding";
import { openPage } from "../router";
import { dayPageTitle, dayTimeOfIso } from "./dates";

// Which face a journal DAY page shows (ADR 0091): the Outline (the markdown file, the
// source of truth), the Day calendar (the same blocks on the day's clock), or the WEEK /
// MONTH faces (the graph's whole calendar, anchored at this page's day). One list, many
// faces.
//
// Page-side view state, not a saved preference — the same shape as the calendar panel's
// open signal (`./panel.ts`, ADR 0083): flipping it is one signal, and the calendar chunk
// itself loads only while a calendar face is chosen. Nothing is written into the notes.

export type JournalFace = "outline" | "day" | "week" | "month";

export const [journalFace, setJournalFace] = createSignal<JournalFace>("outline");

/** A block the Day calendar should REVEAL — scroll to and flash — the next time it draws it.
 *  Set when a block's SCHEDULED/DEADLINE chip jumps to that block's day (`openJournalDayForDate`),
 *  so the jump LANDS ON the block rather than somewhere in the day. A graph-scoped signal: a
 *  block id is graph content, so a graph switch drops a pending jump (its reader only scrolls
 *  and flashes a mounted chip — never a write, so it needs no binding guard). */
export const [journalRevealBlock, setJournalRevealBlock] = graphScopedSignal<string>();

/** Open the journal DAY page a planning/date value names, on its Day calendar face, with
 *  `blockId` revealed once that face draws it. Returns false when the value names no whole day,
 *  so the caller keeps its own affordance. Reads `value` only; O(value). */
export function openJournalDayForDate(value: string, blockId?: string): boolean {
  const found = dayTimeOfIso(value);
  if (!found) return false;
  setJournalFace("day");
  setJournalRevealBlock(blockId ?? null);
  openPage(dayPageTitle(found.day), "journal");
  return true;
}

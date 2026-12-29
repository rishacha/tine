import { createSignal } from "solid-js";
import { graphScopedSignal } from "../binding";
import { openPage } from "../router";
import { dayPageTitle, dayTimeOfIso, type DayKey } from "./dates";

// Which face a journal DAY page shows (ADR 0091): the Outline (the markdown file, the
// source of truth), the Day calendar (the same blocks on the day's clock), or the WEEK /
// MONTH faces (the graph's whole calendar, anchored at this page's day). One list, many
// faces.
//
// Page-side view state, not a saved preference — the same shape as the calendar panel's
// open signal (`./panel.ts`, ADR 0083): flipping it is one signal, and the calendar chunk
// itself loads only while a calendar face is chosen. Nothing is written into the notes.
//
// One signal serves every journal page, so it also OUTLIVES the page it was set on: landing
// on another day would otherwise re-draw the grid it was clicked from. Every way INTO a day
// therefore sets the face it needs (`openJournalDay` below), which is what the SCHEDULED /
// DEADLINE chips and the journal faces' own day/chip clicks all go through.

export type JournalFace = "outline" | "day" | "week" | "month";

export const [journalFace, setJournalFace] = createSignal<JournalFace>("outline");

/** A block the Day calendar should REVEAL — scroll to and flash — the next time it draws it.
 *  Set when a block's SCHEDULED/DEADLINE chip jumps to that block's day (`openJournalDayForDate`),
 *  so the jump LANDS ON the block rather than somewhere in the day. A graph-scoped signal: a
 *  block id is graph content, so a graph switch drops a pending jump (its reader only scrolls
 *  and flashes a mounted chip — never a write, so it needs no binding guard). */
export const [journalRevealBlock, setJournalRevealBlock] = graphScopedSignal<string>();

/** Open a journal DAY page from a calendar day key, on its Day face, with `blockId` revealed
 *  once that face draws it. The face is a session signal that OUTLIVES the page it was set on
 *  (the tick above), so a jump that only changed the page would re-draw the grid it was
 *  clicked from and show nothing of the block: every way INTO a day — a calendar chip, a day
 *  number, a planning date — sets the face it needs. Reads its arguments only; no write. */
export function openJournalDay(day: DayKey, blockId?: string): void {
  setJournalFace("day");
  setJournalRevealBlock(blockId ?? null);
  openPage(dayPageTitle(day), "journal");
}

/** Open the journal DAY page a planning/date value names, on its Day calendar face, with
 *  `blockId` revealed once that face draws it. Returns false when the value names no whole day,
 *  so the caller keeps its own affordance. Reads `value` only; O(value). */
export function openJournalDayForDate(value: string, blockId?: string): boolean {
  const found = dayTimeOfIso(value);
  if (!found) return false;
  openJournalDay(found.day, blockId);
  return true;
}

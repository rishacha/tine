import { createSignal } from "solid-js";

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

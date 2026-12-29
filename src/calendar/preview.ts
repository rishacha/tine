import { createSignal } from "solid-js";
import type { CalendarEvent } from "./collector";

/** The item a pointer is resting on, with the viewport rect its own chip reported. ONE card per
 *  calendar surface: a chip clips its children (`-webkit-line-clamp` plus `overflow: hidden`), so
 *  the preview cannot be drawn inside the chip it describes — the surface draws it beside the
 *  chip instead, where it can be as tall as the record needs. */
export interface CalendarPreviewAnchor {
  event: CalendarEvent;
  anchor: { top: number; bottom: number; left: number; right: number };
}

const [preview, setPreview] = createSignal<CalendarPreviewAnchor | null>(null);

/** The record to preview, or null. Read by the surface's one `<CalendarPreview>`. */
export const calendarPreview = preview;

/** Preview `event` beside `chip`. Called on hover and on keyboard focus, so the details are
 *  reachable without a pointer. */
export function showCalendarPreview(event: CalendarEvent, chip: HTMLElement): void {
  const rect = chip.getBoundingClientRect();
  setPreview({ event, anchor: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right } });
}

/** Hide the preview: on pointer-leave, on blur, and whenever the calendar's own state moves (a
 *  period step, a drag) so no card outlives the item it describes. */
export function hideCalendarPreview(): void {
  setPreview(null);
}

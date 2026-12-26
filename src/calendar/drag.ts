import { blockWritable, readSchedule, setBlockProperty, setSchedule, withUndoUnit } from "../document";
import type { CalendarDateField, CalendarEvent, CalendarSpanField } from "./collector";
import { localDateFromDayKey } from "../journal";
import { addDays, appFrameTimeInZone, daysBetween, localIsoOf, minutesOfDay, minutesToTimeText, MONTH_ROWS, MINUTES_PER_DAY, WEEK_DAYS, type DayKey, type DayTime } from "./dates";

/** Where a gesture dropped: the day, and the minute of that day it landed on. `minutes`
 *  is null in the ALL-DAY band — a slot that names no time (§6.4's cross-band drags). */
export interface Slot {
  day: DayKey;
  minutes: number | null;
}

/** How the pointer maps onto the grid: the snap in minutes (§6.4) and how many pixels one
 *  hour of the hour grid occupies, so a pixel offset becomes minutes without the view and
 *  the write disagreeing about the grid. */
export interface DragGrid {
  snapMinutes: number;
  hourPx: number;
}

export function snapMinutes(minutes: number, snap: number): number {
  const grid = Math.max(1, Math.round(snap));
  return Math.round(minutes / grid) * grid;
}

/** The minute a pixel offset lands on, snapped — how a week-view drag becomes a time. */
export function minutesUnder(y: number, top: number, grid: DragGrid): number {
  const raw = ((y - top) / grid.hourPx) * 60;
  // Above the grid is before midnight and below it is after: clamped into the day rather
  // than answering a negative minute or one past 23:59.
  return Math.max(0, Math.min(MINUTES_PER_DAY - 1, snapMinutes(raw, grid.snapMinutes)));
}

/** How long an item runs, in minutes: its own recorded length, or the display default when
 *  it records no end (`open`) — the length a MOVE preserves. */
export function durationOf(event: CalendarEvent, openMinutes: number): number {
  const from = minutesOfDay(event.time);
  const to = minutesOfDay(event.endTime);
  if (from === null) return 0;
  return to !== null && to > from ? to - from : openMinutes;
}

/** A point on a gesture surface, relative to its top-left, WITH the surface's own size —
 *  only the view knows where its days and hours are, so the measure travels with the point
 *  and a pure function can turn it into a slot. */
export interface SurfacePoint {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The gutter a week grid keeps for its hour labels (the CSS grid's first column). */
export const HOUR_GUTTER_PX = 38;

/** Which day column and minute a point on a week grid names, or null outside it. The
 *  geometry is the grid's own: the gutter, then one equal column per day. `scrollTop` is
 *  the hour scroller's offset — a week scrolls, and a drop must name the hour under the
 *  pointer rather than the one under the top of the viewport. */
export function weekSlotAt(point: SurfacePoint, days: readonly DayKey[], grid: DragGrid, scrollTop = 0): Slot | null {
  const usable = point.width - HOUR_GUTTER_PX;
  if (usable <= 0 || days.length === 0) return null;
  const index = Math.floor((point.x - HOUR_GUTTER_PX) / (usable / days.length));
  if (index < 0 || index >= days.length) return null;
  return { day: days[index], minutes: minutesUnder(point.y + scrollTop, 0, grid) };
}

/** Which month cell a point on the six-week grid names, or null outside it — including in
 *  the weekday head row, which occupies the first row of the same grid. */
export function monthSlotAt(point: SurfacePoint, cells: readonly DayKey[], scrollTop = 0): Slot | null {
  if (cells.length === 0) return null;
  const rowHeight = point.height / (MONTH_ROWS + 1);
  if (rowHeight <= 0) return null;
  const row = Math.floor((point.y + scrollTop) / rowHeight) - 1;
  const column = Math.floor(point.x / (point.width / WEEK_DAYS));
  if (row < 0 || row >= MONTH_ROWS || column < 0 || column >= WEEK_DAYS) return null;
  const index = row * WEEK_DAYS + column;
  // A month view is always six rows tall, so only a short grid can miss the last cells.
  return index < cells.length ? { day: cells[index], minutes: null } : null;
}

/** What a gesture decided to write (§6.4). `day`/`time` are the item's new start;
 *  `endDay`/`endTime` its new end — equal to the start for a one-day item, and null when
 *  the item no longer records an end. */
export interface DragPlan {
  day: DayKey;
  time: string | null;
  endDay: DayKey;
  endTime: string | null;
}

/** Plan a MOVE: the item keeps its length and moves to the slot under the pointer. A
 *  multi-day item shifts both of its ends by the same number of days; a timed item keeps
 *  its duration; a drag between the band and the hour grid adds or drops the time (§6.4). */
export function planMove(event: CalendarEvent, slot: Slot, opts: { openMinutes: number; snapMinutes: number }): DragPlan {
  const dayDelta = daysBetween(event.start, slot.day);
  const endDay = addDays(event.end, dayDelta);
  if (slot.minutes === null) {
    // Into the all-day band: the item loses its time entirely — both ends, because a
    // half-timed interval is not a thing the notes can express.
    return { day: slot.day, time: null, endDay, endTime: null };
  }
  const start = snapMinutes(slot.minutes, opts.snapMinutes);
  const duration = durationOf(event, opts.openMinutes);
  const wasAllDay = event.time === null;
  if (wasAllDay) {
    // Out of the band: the item gains a time, its length the display default (nothing in
    // the record claims one) — and a span keeps its days.
    return { day: slot.day, time: minutesToTimeText(start), endDay, endTime: null };
  }
  const endMinutes = Math.min(MINUTES_PER_DAY - 1, start + duration);
  return {
    day: slot.day,
    time: minutesToTimeText(start),
    endDay,
    endTime: event.endTime === null ? null : minutesToTimeText(endMinutes),
  };
}

/** Plan a RESIZE (§6.4): the bottom edge writes the new end, the top edge the new start,
 *  neither shorter than `minMinutes`. */
export function planResize(
  event: CalendarEvent,
  slot: Slot,
  edge: "start" | "end",
  opts: { minMinutes: number; snapMinutes: number; openMinutes: number },
): DragPlan {
  if (slot.minutes === null) {
    // In the band, a resize moves a SPAN's edge by whole days instead.
    return edge === "end"
      ? { day: event.start, time: event.time, endDay: slot.day > event.start ? slot.day : event.start, endTime: null }
      : { day: slot.day < event.end ? slot.day : event.end, time: event.time, endDay: event.end, endTime: null };
  }
  const minutes = snapMinutes(slot.minutes, opts.snapMinutes);
  const startMinutes = minutesOfDay(event.time);
  const endMinutes = minutesOfDay(event.endTime) ?? (startMinutes ?? 0) + opts.openMinutes;
  if (edge === "end") {
    const least = (startMinutes ?? 0) + opts.minMinutes;
    const end = Math.min(MINUTES_PER_DAY - 1, Math.max(least, minutes));
    return { day: event.start, time: event.time, endDay: slot.day, endTime: minutesToTimeText(end) };
  }
  const most = endMinutes - opts.minMinutes;
  const start = Math.max(0, Math.min(most, minutes));
  return { day: slot.day, time: minutesToTimeText(start), endDay: event.end, endTime: event.endTime === null ? null : minutesToTimeText(endMinutes) };
}

/** Write the plan's day+time into ONE date field. The field the record already uses keeps
 *  the edit minimal (§6.4): a planning facet goes back inside its `<…>` with its repeater
 *  intact, and a property is rewritten in place. A `time` is written into the SAME field —
 *  `at:: 2026-12-14 09:30`, `date:: 2027-03-02 09:30` — so an all-day record that gains a
 *  time gains no second property. */
function writeField(id: string, field: CalendarDateField | CalendarSpanField, day: DayKey, time: string | null): boolean {
  const date = localDateFromDayKey(day);
  const parts = { y: date.getFullYear(), m: date.getMonth(), d: date.getDate() };
  if (field === "scheduled" || field === "deadline") {
    // The repeater survives the move: a repeating task dragged to a new day is still the
    // same repeating task (§6.5's rule about not silently rewriting a series).
    const repeater = readSchedule(id, field)?.repeater ?? null;
    setSchedule(id, field, parts, repeater, time);
    return true;
  }
  const iso = localIsoOf(day);
  setBlockProperty(id, field, time ? `${iso} ${time}` : iso);
  return true;
}

/** Apply a gesture's plan through the document layer's guarded property writes — one undo
 *  step for the whole gesture, and only the fields the record already used (§6.4). Returns
 *  false when nothing could be written: the page is read-only, or the block is gone, and
 *  the view must then let the item snap back to the store's own answer. */
export function writeTimeEdit(event: CalendarEvent, plan: DragPlan): boolean {
  if (!blockWritable(event.id)) return false;
  return withUndoUnit("calendar-gesture", [event.row.page], () => {
    const start = inRecordZone(event, event.field, plan.day, plan.time);
    writeField(event.id, event.field, start.day, start.time);
    if (event.endField) {
      const end = inRecordZone(event, event.endField, plan.endDay, plan.endTime);
      writeField(event.id, event.endField, end.day, end.time);
    }
    return true;
  });
}

/** The day and time to WRITE for one field, in the clock that field is written in (dates.ts
 *  `appFrameTimeInZone`). A gesture lands on an hour the app's grid shows, and a zoned record is
 *  a reading of another clock, so the value is converted back before it is stored: a bar dragged
 *  to 06:00 in the app's zone on a record that happens in New York is written as the New York
 *  time that instant really is — and reads back onto the same line (§6.4: the gesture changes the
 *  record, never the reading of it). An unzoned record — the overwhelming majority — is written
 *  exactly as before, and a zone the platform cannot resolve falls back to the app's own
 *  spelling rather than writing a guess. */
function inRecordZone(event: CalendarEvent, field: CalendarDateField | CalendarSpanField, day: DayKey, time: string | null): DayTime {
  const zone = field === "end" || field === "to" ? event.endZone : event.zone;
  return appFrameTimeInZone(day, time, zone) ?? { day, time };
}

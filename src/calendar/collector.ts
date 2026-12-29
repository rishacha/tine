import { msg, rawText, type UiText } from "../i18n";
import { blockAccentColor } from "../blockColors";
import { validZone, zoneLabel } from "../appZone";
import type { FormulaEvalRow } from "../sheet/formulaEval";
import { recordFacets, tableRowTitle } from "../sheet/tableFields";
import { dayTimeInAppFrame, dayTimeOfIso, instantOfRecorded, minutesOfDay, MINUTES_PER_DAY, type DayKey, type DayTime } from "./dates";

/** One configured calendar source: a query whose rows appear on the calendar.
 *  v1 reads the notes through the same query path a sheet does (ADR 0030/0084), so the
 *  calendar and the table beside it can never disagree about membership. `id` names the
 *  source for filtering and tinting; `label` is what its toggle chip shows, and for a
 *  configured source it is the clause the graph wrote (`#Trip`, `TODO DOING`, `at::`) —
 *  never an invented name; the query text is what the chip answers for. */
export interface CalendarSource {
  id: string;
  /** What the source's toggle chip shows: a catalog message for a source Tine names
   *  itself, raw graph text for a tag or property the user declared — a tag name is the
   *  user's vocabulary, and translating it would rename their data. */
  label: UiText;
  query: string;
}

/** The `id` prefix a source that IS a tag family carries (`tag:Event`). One spelling, read by
 *  the parser that writes it (`config.ts`) and by {@link sourceTagName}, so the tag a chip
 *  names and the colour it is drawn in can never drift apart. */
export const TAG_SOURCE_PREFIX = "tag:";

/** The sources a calendar reads when the graph declares none (§6.3): the dated tasks the
 *  model files by `at::` (ADR 0088), plus the two tag families the LifeOS templates use.
 *  Each is an ordinary query over the notes — the same path a sheet uses — so the calendar
 *  can never disagree with a table about membership (ADR 0030); `label` is what its chip
 *  shows.
 *
 *  The last source, `dated`, is the catch-all that makes the calendar a calendar of EVERY
 *  dated block, not only marker-carrying tasks: a bare `(task)` matches a block only when it
 *  has a TODO/DOING marker (see the store's `task` attribute), so a marker-less block that
 *  carries only `SCHEDULED:`/`DEADLINE:` — or a record filing itself by `at::`/`start::`/
 *  `date::`, such as an expense — reached no source at all and never appeared. `dated` names
 *  those planning and fact-date fields, the same five the collector files by, so "all kinds of
 *  times show up". It sits LAST so a task or tag family keeps the chip it already had. */
export const DEFAULT_CALENDAR_SOURCES: readonly CalendarSource[] = [
  { id: "tasks", label: msg("calendar-source-task"), query: "(task)" },
  { id: `${TAG_SOURCE_PREFIX}Workout`, label: rawText("#Workout"), query: '(tag "Workout")' },
  { id: `${TAG_SOURCE_PREFIX}Event`, label: rawText("#Event"), query: '(tag "Event")' },
  { id: "dated", label: msg("calendar-source-dated"), query: "(or (scheduled) (deadline) (property at) (property start) (property date))" },
];

/** The TAG a source names, or null when the source is not a tag family (a task state, a
 *  property). A tag source is drawn in its tag's colour (ADR 0087), so the reader lives here
 *  beside the prefix rather than being re-derived from the id at each call site. */
export function sourceTagName(source: CalendarSource): string | null {
  return source.id.startsWith(TAG_SOURCE_PREFIX) ? source.id.slice(TAG_SOURCE_PREFIX.length) : null;
}

/** One item on the calendar. A block is ONE item, however many sources find it. */
export interface CalendarEvent {
  /** The block's identity — also the rendering key. */
  id: string;
  /** The row itself, so a click can navigate through the sheet's own opener. */
  row: FormulaEvalRow;
  title: string;
  /** The source that contributed it, for filtering. */
  source: string;
  /** The tag that colours the chip (ADR 0087), or null for an untagged record. */
  tag: string | null;
  /** The block's own `background-color::` accent (blockColors.ts), or null. A colour the
   *  user picked for the block itself, drawn on the chip ahead of the tag's. */
  color: string | null;
  /** OG's marker (TODO/DOING/DONE), for the chip's affordance. */
  marker: string | null;
  start: DayKey;
  /** Inclusive last day; equal to `start` for a one-day item (phase 3.5). */
  end: DayKey;
  /** The field the item's own day came from — what a drag writes back to (§6.4). */
  field: CalendarDateField;
  /** The field that closed the span, when one did; null for a one-day item. */
  endField: CalendarSpanField | null;
  /** `"HH:MM"` when the item names a time — a TIMED item on its hour line (§6.9). */
  time: string | null;
  /** The time on the LAST day, when the record names one. */
  endTime: string | null;
  /** `"HH:MM"` recorded on the DEADLINE, when it names one: what a bar on the *due* day is
   *  drawn at, since the due date is a projection that shows up there (§6.9, ADR 0091). */
  deadlineTime: string | null;
  /** A bare date with no time: shown in the all-day band, never on an hour line. */
  allDay: boolean;
  /** The zone the record's own dates were WRITTEN in (`tz::`), or null when it declares none
   *  — i.e. "this wall clock is the app's own clock". The recorded text is never rewritten;
   *  this only says which clock it is a reading of (dates.ts `dayTimeInAppFrame`). */
  zone: string | null;
  /** What `zone` is called at the item's own instant (`CET`, `GMT+5:30`), for a chip that
   *  names the clock it prints. Null when no zone is declared. */
  zoneLabel: string | null;
  /** The zone the END value was written in (`end-tz::`), defaulting to `zone`: the arrival
   *  zone of a flight. */
  endZone: string | null;
  /** What `endZone` is called at the end's own instant. Null when no zone is declared. */
  endZoneLabel: string | null;
  /** The item's own clock time AS RECORDED, when a zone moved it into the app's frame: the
   *  local truth a reader at the record's place sees (`time` is then the app's frame). Null
   *  when no conversion happened — nothing to say twice. */
  localTime: string | null;
  /** The end's recorded clock time, on the same rule as {@link localTime}. */
  localEndTime: string | null;
  /** The REAL length of a timed item, in minutes, measured between the two instants its zones
   *  name — a flight's length is its flight time, not the difference of two clocks. Null unless
   *  both ends name a time AND the record declares a zone: with no zone there is no instant to
   *  measure between, and the app never invents a duration. */
  durationMinutes: number | null;
  /** The `DEADLINE:`/`deadline::` day, drawn as its own ⚑ flag even when the item's own
   *  day came from somewhere else — a task can be scheduled AND due (§6.9). */
  deadline: DayKey | null;
}

/** Which date field an item's day came from — the field a drag writes back to, so a
 *  gesture changes the property the record already uses and touches nothing else (§6.4's
 *  minimal edit). */
export type CalendarDateField = "scheduled" | "deadline" | "at" | "start" | "date";
/** The fields that can close a span; a start never comes from these, so the two unions
 *  stay separate and a caller cannot ask for a span edge that does not exist. */
export type CalendarSpanField = "end" | "to";

/** The date fields examined, in this model's priority order: the block's **creation / fact
 *  time** first — the record timestamp `at::` (a record's home, ADR 0088), the span's
 *  `start::`, then a plain `date::` — and only then the **plan times** `SCHEDULED:` and
 *  `DEADLINE:`, which are the block's DEADLINE (the end of the window it is active,
 *  creation → deadline), never its start. Each spelling the app and OG write is read: the
 *  planning form arrives as `SCHEDULED: <…>`, and a `scheduled::` property line lands in
 *  `properties`, so both are consulted. */
function dateValues(facets: ReturnType<typeof recordFacets>): { field: CalendarDateField; value: string | null | undefined }[] {
  if (!facets) return [];
  const props = new Map(facets.properties);
  return [
    { field: "at", value: props.get("at") },
    { field: "start", value: props.get("start") },
    { field: "date", value: props.get("date") },
    { field: "scheduled", value: facets.scheduled ?? props.get("scheduled") },
    { field: "deadline", value: facets.deadline ?? props.get("deadline") },
  ];
}

/** The clocks a record declares: the zone its own dates were written in (`tz::`) and the zone
 *  its END was written in (`end-tz::` — the arrival zone of a flight, defaulting to the first).
 *  A name this platform cannot resolve is NOT a zone, and the record is then read exactly as
 *  written rather than converted through a guess. O(1). */
function zonesOf(facets: ReturnType<typeof recordFacets>): { zone: string | null; endZone: string | null } {
  const props = facets ? new Map(facets.properties) : new Map<string, string>();
  const declared = props.get("tz");
  const zone = validZone(declared) ? declared.trim() : null;
  const declaredEnd = props.get("end-tz");
  return { zone, endZone: validZone(declaredEnd) ? declaredEnd.trim() : zone };
}

/** The first of those values that names a day, with its time, its field, and the text it was
 *  read from — resolved through the record's own zone when it declares one. */
function startOf(
  facets: ReturnType<typeof recordFacets>,
  zone: string | null,
): (DayTime & { field: CalendarDateField; value: string | null | undefined }) | null {
  for (const entry of dateValues(facets)) {
    const found = dayTimeInAppFrame(entry.value, zone);
    if (found) return { ...found, field: entry.field, value: entry.value };
  }
  return null;
}

/** How the item's own day relates to a declared span: `end::`/`to::` close it, and the
 *  last day's time comes from the same value, read in the END's own zone (the arrival zone).
 *  An end on the SAME day is not a span — it is that item's end TIME, which the hour line
 *  needs. A span that ends before it begins is clamped to its start rather than drawn
 *  backwards. */
function spanOf(
  facets: ReturnType<typeof recordFacets>,
  start: DayTime,
  endZone: string | null,
): { end: DayKey; endTime: string | null; endField: CalendarSpanField | null; value: string | null | undefined } {
  const props = facets ? new Map(facets.properties) : new Map<string, string>();
  for (const field of ["end", "to"] as const) {
    const value = props.get(field);
    const found = dayTimeInAppFrame(value, endZone);
    if (!found) continue;
    if (found.day > start.day) return { end: found.day, endTime: found.time, endField: field, value };
    if (found.day === start.day && found.time) return { end: start.day, endTime: found.time, endField: field, value };
  }
  return { end: start.day, endTime: start.time, endField: null, value: undefined };
}

/** The value that names the deadline: an explicit `DEADLINE:`/`deadline::`, else the plan
 *  time `SCHEDULED:`/`scheduled::` — in this model any scheduled block is a deadline, the
 *  end of the window it is active (creation → deadline). */
function deadlineValue(facets: ReturnType<typeof recordFacets>): string | null | undefined {
  if (!facets) return undefined;
  const props = new Map(facets.properties);
  return facets.deadline ?? props.get("deadline") ?? facets.scheduled ?? props.get("scheduled");
}

/** The deadline day, whenever one is declared — the ⚑ flag's own answer, independent of
 *  which field decided the item's day (a task can be created AND due, §6.9). It is the
 *  block's own plan, so it is read in the block's own zone. */
function deadlineOf(facets: ReturnType<typeof recordFacets>, zone: string | null): DayKey | null {
  return dayTimeInAppFrame(deadlineValue(facets), zone)?.day ?? null;
}

/** The clock time on that same deadline — the due day's bar time. Null when the deadline
 *  names none, so the due day falls back to an untimed mark in the Notes band. */
function deadlineTimeOf(facets: ReturnType<typeof recordFacets>, zone: string | null): string | null {
  return dayTimeInAppFrame(deadlineValue(facets), zone)?.time ?? null;
}

/** The items one source contributes: every row that names a day. A row with no date is
 *  NOT on the calendar — the collector never invents a day (the same honesty rule as
 *  §5.20's missing band). O(rows). */
export function calendarEvents(rows: readonly FormulaEvalRow[], source: CalendarSource): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  for (const row of rows) {
    const facets = recordFacets(row);
    const { zone, endZone } = zonesOf(facets);
    const start = startOf(facets, zone);
    if (start === null) continue;
    const span = spanOf(facets, start, endZone);
    // The two instants the zones name — what a REAL length needs, and what names each clock on
    // the chip. Null throughout an unzoned record, which is read exactly as it always was.
    const startInstant = instantOfRecorded(start.value, zone);
    const endInstant = instantOfRecorded(span.value, endZone);
    const recordedStart = dayTimeOfIso(start.value)?.time ?? null;
    const recordedEnd = dayTimeOfIso(span.value)?.time ?? null;
    out.push({
      id: row.id,
      row,
      title: tableRowTitle(row),
      source: source.id,
      tag: facets?.tags[0] ?? null,
      color: blockAccentColor(facets?.properties ?? []) ?? null,
      marker: facets?.marker ?? null,
      start: start.day,
      end: span.end,
      field: start.field,
      endField: span.endField,
      time: start.time,
      endTime: span.endTime,
      allDay: start.time === null,
      deadline: deadlineOf(facets, zone),
      deadlineTime: deadlineTimeOf(facets, zone),
      zone,
      zoneLabel: zone === null ? null : zoneLabel(zone, startInstant),
      endZone,
      endZoneLabel: endZone === null ? null : zoneLabel(endZone, endInstant ?? startInstant),
      localTime: recordedStart !== null && recordedStart !== start.time ? recordedStart : null,
      localEndTime: recordedEnd !== null && recordedEnd !== span.endTime ? recordedEnd : null,
      durationMinutes:
        startInstant !== null && endInstant !== null && endInstant > startInstant ? Math.round((endInstant - startInstant) / 60_000) : null,
    });
  }
  return out;
}

/** The events a DAY PAGE's own blocks contribute (ADR 0091): a block with a fact-time
 *  keeps its own day and time (it is homed here, ADR 0088), and a block with NO date is
 *  still ON this day — that is its home — so it becomes an untimed (all-day) item for the
 *  Notes band rather than being dropped, which is what `calendarEvents` does for a query
 *  row. A block the page holds whose date names ANOTHER day is drawn untimed on the page's
 *  day for the same reason: the page is its home, the fact-day move (ADR 0088) is not a
 *  load-time step, and the face must never disagree with the Outline about membership. O(rows). */
export function pageDayEvents(rows: readonly FormulaEvalRow[], day: DayKey, source: CalendarSource): CalendarEvent[] {
  const dated = calendarEvents(rows, source);
  // Keep a member whose own day is one this page draws — the day itself, or a span covering
  // it — and re-home the rest to an untimed mark on the page's day, so a block can never fall
  // between the two zones and vanish (a date that names another day would otherwise be drawn
  // on a column this face does not render).
  const events = dated.map((event) => {
    if (day >= event.start && day <= event.end) return event;
    // One exception to "untimed here": when this page IS the day the block is due, its own
    // deadline time places the mark, exactly as the graph's copy of the same block would.
    const due = event.deadline === day ? event.deadlineTime : null;
    // The mark is a projection of the page, not of the record's own clock, so nothing claims a
    // length or a converted time here — the zone the record declares stays named.
    return {
      ...event,
      start: day,
      end: day,
      field: (event.deadline === day ? "deadline" : "at") as CalendarDateField,
      endField: null,
      time: due,
      endTime: null,
      allDay: due === null,
      localTime: null,
      localEndTime: null,
      durationMinutes: null,
    };
  });
  const placed = new Set(events.map((event) => event.id));
  for (const row of rows) {
    if (placed.has(row.id)) continue;
    const facets = recordFacets(row);
    events.push({
      id: row.id,
      row,
      title: tableRowTitle(row),
      source: source.id,
      tag: facets?.tags[0] ?? null,
      color: blockAccentColor(facets?.properties ?? []) ?? null,
      marker: facets?.marker ?? null,
      start: day,
      end: day,
      field: "at",
      endField: null,
      time: null,
      endTime: null,
      allDay: true,
      deadline: null,
      deadlineTime: null,
      zone: null,
      zoneLabel: null,
      endZone: null,
      endZoneLabel: null,
      localTime: null,
      localEndTime: null,
      durationMinutes: null,
    });
  }
  return events;
}

/** Merge the sources' items into one list: one entry per block (the first source to
 *  name it wins, so a task also tagged `#Expense` is not drawn twice), sorted by day and
 *  then by title, so a month view's chips are in a stable order. O(items log items). */
export function mergeCalendarEvents(items: readonly CalendarEvent[]): CalendarEvent[] {
  const seen = new Set<string>();
  const merged: CalendarEvent[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

/** The item's own words with the TAG's text taken out: the calendar draws a tag as its BADGE
 *  (ADR 0087), never as the `#name` a block happens to spell in its own text — so a record that
 *  says `Hello #test` reads "Hello" beside the tag, rather than the tag twice. The tag is spelled
 *  `#Name` or `#[[Name]]`, in any case; a longer word that merely begins with it (`#testing`) is
 *  the block's own text and stays. Whitespace left behind by the removal is tidied. O(title). */
export function titleWithoutTag(title: string, tag: string | null): string {
  const name = tag?.trim();
  if (!name) return title;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return title
    .replace(new RegExp(`#\\[\\[${escaped}\\]\\]`, "gi"), " ")
    .replace(new RegExp(`#${escaped}(?![\\w/-])`, "gi"), " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when `day` shows the item ONLY because it is due then. Such a mark carries the
 *  deadline, not the block's own plan: a time gesture on it would write the wrong field, so a
 *  view leaves it ungrabable — the deadline is edited on the block, never by dragging the mark
 *  it casts (§6.4). */
export function dueOnly(event: CalendarEvent, day: DayKey): boolean {
  return day === event.deadline && !(day >= event.start && day <= event.end);
}

/** Whether an item appears on a day: every day it spans, and the day it is DUE (§6.9). The due
 *  day is an appearance of the ONE block — a projection, never a second block (ADR 0088/0091) —
 *  so a view may draw it there without the item becoming two items. */
export function appearsOn(event: CalendarEvent, day: DayKey): boolean {
  return (day >= event.start && day <= event.end) || dueOnly(event, day);
}

/** The events that touch a day, in the sorted order above. A multi-day item appears on
 *  EVERY day it spans (phase 3.5), and an item appears on its deadline day (§6.9). */
export function eventsByDay(items: readonly CalendarEvent[], days: readonly DayKey[]): Map<DayKey, CalendarEvent[]> {
  const wanted = new Set(days);
  const byDay = new Map<DayKey, CalendarEvent[]>();
  for (const day of days) byDay.set(day, []);
  for (const item of items) {
    for (const day of days) {
      if (!wanted.has(day)) continue;
      if (appearsOn(item, day)) byDay.get(day)!.push(item);
    }
  }
  for (const list of byDay.values()) list.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  return byDay;
}

/** A timed item's place on one day's hour line, in minutes from midnight. */
export interface TimedLane {
  event: CalendarEvent;
  from: number;
  to: number;
  /** True when the record names no end time: the length is a display default, not a
   *  recorded duration, and the view marks it as such rather than implying a length. */
  open: boolean;
  /** Which END of a multi-day record this bar is, when it is one: `"start"` is a stay's
   *  check-in day (its time to midnight), `"end"` its check-out day (midnight to its time),
   *  and null for the record's own single day. A bar on an end is a SEGMENT of a span, not
   *  the record's own day — so a drag must not be written as an edit of that record's start
   *  date (the view withholds the gesture; the span is edited on its block or its band chip). */
  edge: "start" | "end" | null;
  /** The lane this item occupies, and how many lanes share the day (§6.8 overlap). */
  lane: number;
  lanes: number;
}

/** The display length of a timed item with no end recorded, in minutes. */
export const OPEN_ITEM_MINUTES = 30;

/** Where an item's time puts it on a day's hour line. A single-day timed item runs from
 *  its time to its end time; one with no end gets the display default and `open`. A day the
 *  item is merely DUE on draws the DEADLINE's own time instead — the due date is a projection
 *  that shows up, and it may not claim the slot of a day the block does not own.
 *
 *  A TIMED SPAN (a stay, a flight that crosses midnight) has a clock position on the two days
 *  that OWN its ends and none in between: its first day runs from its own time to the end of
 *  that day, its last day from the start of the day to its own end time, and a day it merely
 *  covers has no hour to be at — that one keeps the all-day band's run of days. So the grid
 *  and the band never draw the same item on the same day, and a hotel's check-in and
 *  check-out are read in the grid where they happen instead of only as a band chip. A span
 *  with no clock at an end has no hour line at that end (an all-day span is the band's). */
function minutesOnDay(event: CalendarEvent, day: DayKey): { from: number; to: number; open: boolean; edge: "start" | "end" | null } | null {
  // The item's own day, when it is one day: its time to its end time, or the display default.
  if (day === event.start && day === event.end) {
    const from = minutesOfDay(event.time);
    if (from === null) return null;
    const end = minutesOfDay(event.endTime);
    const to = end !== null && end > from ? end : from + OPEN_ITEM_MINUTES;
    return { from, to, open: end === null || end <= from, edge: null };
  }
  // A day the item is only DUE on draws the deadline's clock, never a length of its own.
  if (day === event.deadline) {
    const from = minutesOfDay(event.deadlineTime);
    return from === null ? null : { from, to: from + OPEN_ITEM_MINUTES, open: true, edge: null };
  }
  // The span's own ends: the first day to midnight, the last day from midnight.
  if (day === event.start && day < event.end) {
    const from = minutesOfDay(event.time);
    return from === null ? null : { from, to: MINUTES_PER_DAY, open: false, edge: "start" };
  }
  if (day === event.end && day > event.start) {
    const to = minutesOfDay(event.endTime);
    return to === null ? null : { from: 0, to, open: false, edge: "end" };
  }
  return null;
}

/** The timed items of one day, placed and given side-by-side lanes so overlapping items
 *  are both visible (§6.8). Lane counts are computed per CLUSTER of mutually overlapping
 *  items: an isolated item keeps the full column width even when another part of the day
 *  is busy. O(items log items). */
export function timedLanes(events: readonly CalendarEvent[], day: DayKey): TimedLane[] {
  const placed: { event: CalendarEvent; from: number; to: number; open: boolean; edge: "start" | "end" | null }[] = [];
  for (const event of events) {
    const position = minutesOnDay(event, day);
    if (position) placed.push({ event, ...position });
  }
  placed.sort((a, b) => a.from - b.from || a.to - b.to || a.event.title.localeCompare(b.event.title));

  const lanes: TimedLane[] = [];
  let cluster: typeof placed = [];
  let clusterEnd = -1;
  const flush = () => {
    if (cluster.length === 0) return;
    const laneEnds: number[] = [];
    const assigned: { item: (typeof placed)[number]; lane: number }[] = [];
    for (const item of cluster) {
      let lane = laneEnds.findIndex((end) => end <= item.from);
      if (lane < 0) {
        lane = laneEnds.length;
        laneEnds.push(item.to);
      } else {
        laneEnds[lane] = item.to;
      }
      assigned.push({ item, lane });
    }
    const total = Math.max(1, laneEnds.length);
    for (const { item, lane } of assigned) lanes.push({ ...item, lane, lanes: total });
    cluster = [];
    clusterEnd = -1;
  };
  for (const item of placed) {
    if (cluster.length > 0 && item.from >= clusterEnd) flush();
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.to);
  }
  flush();
  return lanes;
}

/** The items a day shows in the ALL-DAY band (§6.9): an item with a bare date on every day
 *  it touches, a MULTI-DAY item on every day it covers — a trip reads as one run of days —
 *  and an item that is DUE that day, which is a projection showing up rather than a second
 *  block (ADR 0091). Nothing is drawn both in the band and on the same day's hour line: a
 *  timed span's OWN end days are the grid's (`minutesOnDay`), so what lands here is the
 *  middle of a stay and every day of a span that names no clock at all. */
export function bandEvents(events: readonly CalendarEvent[], day: DayKey): CalendarEvent[] {
  return events
    .filter((event) => {
      if (minutesOnDay(event, day) !== null) return false;
      if (dueOnly(event, day)) return true;
      return day >= event.start && day <= event.end && (event.allDay || event.start !== event.end);
    })
    .sort((a, b) => a.start - b.start || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

/** The ⚑ deadlines that fall on a day (§6.9) — a task can be scheduled AND due, so this is
 *  read from the deadline field alone, never from the item's own day. */
export function deadlineFlags(events: readonly CalendarEvent[], day: DayKey): CalendarEvent[] {
  return events
    .filter((event) => event.deadline === day)
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

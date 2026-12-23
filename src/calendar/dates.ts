import { appNow, journalTitle, localCalendarDate, localDateFromDayKey, localDayKey } from "../journal";
import { parseIsoDateLike } from "../sheet/typed";

/** A local calendar day in the app's OWN frame: the `yyyymmdd` key `journal.ts` owns
 *  (`localDayKey`). The calendar and the journal therefore cannot disagree about which
 *  day a date names — there is one day frame, not two (LifeOS §6, ADR 0088). */
export type DayKey = number;

/** Sunday = 0 … Saturday = 6 — a JS `Date.getDay()` index, the same frame
 *  `firstDayOfWeek()` (`src/ui.ts`) returns from the graph's `:start-of-week`. A value
 *  outside 0..6 is normalized rather than rejected, so a caller never has to validate
 *  what the graph's config contains. */
export type WeekStart = number;

const normalizeWeekStart = (weekStart: WeekStart): number =>
  ((Math.trunc(weekStart) % WEEK_DAYS) + WEEK_DAYS) % WEEK_DAYS;

export const WEEK_DAYS = 7;
/** A month view is always six week rows tall, so its height never jumps between months
 *  (phase 3.2). */
export const MONTH_ROWS = 6;
/** How many chips a day cell shows before it counts the rest (phase 3.4). */
export const CHIPS_PER_DAY = 3;

/** The day an ISO date/time value names, or null when it is not a whole date.
 *  `parseIsoDateLike` yields a ZERO-based month (as `localCalendarDate` wants), so it is
 *  passed through unreduced — reducing it again would file every record a month early. */
export function dayKeyOfIso(value: string | null | undefined): DayKey | null {
  if (!value) return null;
  const parts = parseIsoDateLike(value);
  if (!parts) return null;
  const date = localCalendarDate(parts.y, parts.m, parts.d);
  return date ? localDayKey(date) : null;
}

/** Today, in the app clock's local frame. */
export function todayKey(now: Date = appNow()): DayKey {
  return localDayKey(now);
}

/** The day's page title — what a day-cell head opens and what a day names. */
export function dayPageTitle(key: DayKey): string {
  return journalTitle(localDateFromDayKey(key));
}

/** A month, zero-based like `Date`. */
export interface MonthCursor {
  year: number;
  month: number;
}

export function cursorOf(key: DayKey, date = localDateFromDayKey(key)): MonthCursor {
  return { year: date.getFullYear(), month: date.getMonth() };
}

export function cursorOfNow(now: Date = appNow()): MonthCursor {
  return { year: now.getFullYear(), month: now.getMonth() };
}

export function addMonths(cursor: MonthCursor, delta: number): MonthCursor {
  const total = cursor.year * 12 + cursor.month + delta;
  return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 };
}

/** The month's first day as a day key — how a month step moves the panel's anchor. */
export function cursorStartKey(cursor: MonthCursor): DayKey {
  return localDayKey(localCalendarDate(cursor.year, cursor.month, 1) ?? new Date(cursor.year, cursor.month, 1));
}

/** One cell of the month grid. */
export interface DayCell {
  key: DayKey;
  date: Date;
  /** False for the leading/trailing days a month view borrows from its neighbours. */
  inMonth: boolean;
  today: boolean;
}

/** The six week rows a month view draws, from `weekStart`. A cell's `key` is the app's
 *  day key, so an event's `start` matches a cell by value. */
export function monthGrid(cursor: MonthCursor, opts: { weekStart?: WeekStart; today?: DayKey } = {}): DayCell[] {
  const weekStart = normalizeWeekStart(opts.weekStart ?? 1);
  const today = opts.today ?? todayKey();
  const first = localCalendarDate(cursor.year, cursor.month, 1) ?? new Date(cursor.year, cursor.month, 1);
  const lead = (first.getDay() - weekStart + WEEK_DAYS) % WEEK_DAYS;
  const cells: DayCell[] = [];
  for (let i = 0; i < MONTH_ROWS * WEEK_DAYS; i++) {
    const date = new Date(first.getFullYear(), first.getMonth(), first.getDate() - lead + i);
    const key = localDayKey(date);
    cells.push({ date, key, inMonth: date.getMonth() === cursor.month && date.getFullYear() === cursor.year, today: key === today });
  }
  return cells;
}

/** The month's title in the active locale ("December 2026"). Date NAMES come from the
 *  platform (`Intl`), never from the message catalog — they are not ours to translate. */
export function monthTitle(cursor: MonthCursor, locale: string): string {
  const date = localCalendarDate(cursor.year, cursor.month, 1) ?? new Date(cursor.year, cursor.month, 1);
  return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(date);
}

/** The weekday column heads, ordered from `weekStart`, in the active locale. */
export function weekdayHeads(locale: string, weekStart: WeekStart = 1): string[] {
  // 2023-01-01 is a Sunday, so `weekStart + i` names the i-th column's weekday.
  const format = new Intl.DateTimeFormat(locale, { weekday: "short" });
  const start = normalizeWeekStart(weekStart);
  return Array.from({ length: WEEK_DAYS }, (_, i) => format.format(new Date(2023, 0, 1 + ((start + i) % WEEK_DAYS))));
}

/** A day's number as a day cell prints it. */
export function dayNumber(cell: DayCell): number {
  return cell.date.getDate();
}

export const MINUTES_PER_DAY = 24 * 60;
/** The shortest bar a timed item draws, in minutes — a 5-minute item must stay visible on
 *  the hour line rather than vanish between two rows. */
export const MIN_BAR_MINUTES = 15;

/** Pixels per hour in a week view. The layout sets it as the `--calendar-hour` custom
 *  property and the drag maths measures with it, so a bar's height and a drop's time can
 *  never disagree about the grid. */
export const CALENDAR_HOUR_PX = 34;

/** A day plus the time it names, if any — the pair the calendar files an item by. */
export interface DayTime {
  day: DayKey;
  /** `"HH:MM"`, or null when the value names a bare date (an ALL-DAY item, §6.9). */
  time: string | null;
}

/** Read one date value as a day and an optional time.
 *
 *  Accepts what the app and OG write — `YYYY-MM-DD`, `YYYY-MM-DD HH:MM[:SS]`, and OG's
 *  planning form `<YYYY-MM-DD DayName [HH:MM]>` — because the calendar must place a TIMED
 *  item on its hour line (§6.9), and a parser that stopped at the date would silently turn
 *  every timed item into an all-day one. The time may follow the date directly or after
 *  OG's weekday token, so the tokens are scanned rather than the string sliced. */
export function dayTimeOfIso(value: string | null | undefined): DayTime | null {
  if (!value) return null;
  const text = value.trim().replace(/^</, "").replace(/>$/, "").trim();
  const tokens = text.split(/\s+/);
  const day = dayKeyOfIso(tokens[0]);
  if (day === null) return null;
  let time: string | null = null;
  for (const token of tokens.slice(1)) {
    const found = /^(\d{2}:\d{2})(?::\d{2})?$/.exec(token);
    if (found) {
      time = found[1];
      break;
    }
  }
  return { day, time };
}

/** `"HH:MM"` as minutes from midnight, or null when it is not a time. */
export function minutesOfDay(time: string | null | undefined): number | null {
  if (!time) return null;
  const found = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!found) return null;
  const hours = Number(found[1]);
  const minutes = Number(found[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/** A day key as the ISO date the notes are written in (`YYYY-MM-DD`) — the one date
 *  spelling the app writes into properties (never a locale-shaped one, which the parser
 *  would not read back). */
export function localIsoOf(day: DayKey): string {
  const date = localDateFromDayKey(day);
  return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** A minute of the day as the clock time the notes are written in (`HH:MM`). */
export function minutesToTimeText(minutes: number): string {
  const clamped = Math.max(0, Math.min(MINUTES_PER_DAY - 1, Math.round(minutes)));
  return `${String(Math.floor(clamped / 60)).padStart(2, "0")}:${String(clamped % 60).padStart(2, "0")}`;
}

/** A day moved by whole days, in the local calendar (never by adding to a day key, which
 *  would produce impossible days at a month boundary). */
export function addDays(day: DayKey, delta: number): DayKey {
  const date = localDateFromDayKey(day);
  return localDayKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() + delta));
}

/** Whole days from `from` to `to` (negative when `to` is earlier), counted in the local
 *  calendar. The difference is taken in UTC of the LOCAL y/m/d components, so a DST
 *  transition between the two days neither adds nor loses a day (the calendar's deadline
 *  tints and span lengths must not depend on when the clocks changed). */
export function daysBetween(from: DayKey, to: DayKey): number {
  const a = localDateFromDayKey(from);
  const b = localDateFromDayKey(to);
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcB - utcA) / 86_400_000);
}

/** The first day of the week that contains `day`. */
export function weekStartOf(day: DayKey, weekStart: WeekStart = 1): DayKey {
  const date = localDateFromDayKey(day);
  const back = (date.getDay() - normalizeWeekStart(weekStart) + WEEK_DAYS) % WEEK_DAYS;
  return addDays(day, -back);
}

/** The seven days of the week containing `day`. */
export function weekDays(day: DayKey, weekStart: WeekStart = 1): DayKey[] {
  const first = weekStartOf(day, weekStart);
  return Array.from({ length: WEEK_DAYS }, (_, i) => addDays(first, i));
}

/** The week's title, in the active locale. `Intl` formats the RANGE itself, so no
 *  separator or day/month spelling is ours to get wrong. */
export function weekTitle(days: readonly DayKey[], locale: string): string {
  if (days.length === 0) return "";
  const format = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", year: "numeric" });
  return format.formatRange(localDateFromDayKey(days[0]), localDateFromDayKey(days[days.length - 1]));
}

/** A single day's title in the active locale (a week column's head). */
export function dayTitle(day: DayKey, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric" }).format(localDateFromDayKey(day));
}

/** An hour label, 24-hour in every locale (`Intl` would render 3 PM as "3 PM"; a
 *  CALENDAR's gutter reads hours as numbers, and the app writes times the same way). */
export function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

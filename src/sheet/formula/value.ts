import { parseIsoDateLike, utcCalendarMillis, type IsoDateParts } from "../typed";

export type DurationUnit = "s" | "m" | "h" | "d" | "w" | "M" | "y";

export type FormulaValue =
  | { kind: "text"; value: string }
  | { kind: "number"; value: number; disclosure?: ValueDisclosure }
  | { kind: "boolean"; value: boolean }
  | { kind: "date"; value: IsoDateParts; source: string }
  | { kind: "duration"; n: number; unit: DurationUnit; fromMs?: number; toMs?: number }
  | { kind: "list"; values: FormulaValue[] }
  | { kind: "null" }
  | { kind: "error"; message: string };

/** How many inputs an aggregate could not count (§9.4). Carried on the value so a rollup
 *  discloses its skips exactly the way the sheet's aggregate footer does: the same
 *  `skipped` the query engine returns (`QueryStatisticsCell.skipped`, `queryAggregate.ts`)
 *  and the Rust cell's (`Cell::Number/Marker { skipped }`, `query/statistics.rs`).
 *  Attached only when non-zero, so a plain number keeps the shape every reader expects. */
export interface ValueDisclosure {
  skipped: number;
}

export type FormulaDateValue = Extract<FormulaValue, { kind: "date" }>;
export type FormulaDurationValue = Extract<FormulaValue, { kind: "duration" }>;
export type FormulaErrorValue = Extract<FormulaValue, { kind: "error" }>;

export function textValue(value: string): FormulaValue {
  return { kind: "text", value };
}

export function numberValue(value: number): FormulaValue {
  return { kind: "number", value };
}

export function booleanValue(value: boolean): FormulaValue {
  return { kind: "boolean", value };
}

export function nullValue(): FormulaValue {
  return { kind: "null" };
}

export function errorValue(message: string): FormulaErrorValue {
  return { kind: "error", message };
}

export function isErrorValue(value: FormulaValue): value is FormulaErrorValue {
  return value.kind === "error";
}

export function parseDateValue(source: string): FormulaDateValue | null {
  const value = parseIsoDateLike(source);
  return value ? { kind: "date", value, source } : null;
}

export function makeDateValue(y: number, m: number, d: number, hour = 0, minute = 0, includeTime = false): FormulaDateValue {
  const date = `${String(y).padStart(4, "0")}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const time = includeTime || hour !== 0 || minute !== 0 ? ` ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}` : "";
  const source = `${date}${time}`;
  const parsed = parseDateValue(source);
  if (!parsed) return { kind: "date", value: { y, m, d, time: time ? time.slice(1) : null }, source };
  return parsed;
}

export function dateValueFromDate(date: Date, includeTime: boolean): FormulaDateValue {
  return makeDateValue(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    includeTime ? date.getUTCHours() : 0,
    includeTime ? date.getUTCMinutes() : 0,
    includeTime,
  );
}

/** The evaluator's calendar frame for the clock. Formula dates are zone-less
 *  calendar values held as UTC fields (`dateToUtcDate`, `dateValueFromDate`), but
 *  the app clock is an instant whose LOCAL getters carry the user's wall clock
 *  (`appNow()`, src/journal.ts). This returns the Date whose UTC fields equal
 *  that wall clock, so `today()`, `now()` and `.relative()` read the user's
 *  calendar day. The one conversion, applied where the clock enters `evaluate`. */
export function wallClockAsCalendarDate(instant: Date): Date {
  return new Date(instant.getTime() - instant.getTimezoneOffset() * 60_000);
}

export function dateToUtcDate(value: FormulaDateValue): Date {
  const time = value.value.time;
  const hour = time ? Number(time.slice(0, 2)) : 0;
  const minute = time ? Number(time.slice(3, 5)) : 0;
  return new Date(utcCalendarMillis(value.value.y, value.value.m, value.value.d, hour, minute));
}

export function parseDurationValue(value: string): FormulaDurationValue | null {
  const m = /^(\d+)([smhdwMy])$/.exec(value);
  if (!m) return null;
  return { kind: "duration", n: Number(m[1]), unit: m[2] as DurationUnit };
}

/** A duration read off two instants — the result of subtracting two dates. `fromMs`
 *  and `toMs` are the two UTC calendar millis, kept so that calendar-aware accessors
 *  (`.months`, `.years`) are exact rather than approximated from a day count; `n`/
 *  `unit` (= whole days) keep the value printable and comparable like any duration. */
export function spanDuration(fromMs: number, toMs: number): FormulaDurationValue {
  return { kind: "duration", n: Math.trunc((toMs - fromMs) / 86_400_000), unit: "d", fromMs, toMs };
}

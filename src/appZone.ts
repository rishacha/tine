// The graph's declared TIME ZONE (the calendar settings attachment's `tine.calendar.tz::`),
// and the arithmetic that makes it usable.
//
// Tine's model keeps every date as plain wall-clock text with no zone on it
// (`at:: 2026-12-25 09:30`, `SCHEDULED: <…>`, `to::`), and ONE clock decides which
// day it is for the whole app: `appNow()` in journal.ts, whose skew already exists
// to agree with the backend's zone rules (GH #607, src/appClock.guard.test.ts).
// A declared zone is the same kind of correction with the user as its author: the
// zone's offset for *now* replaces the device's, so journal membership, a new
// block's `at::` stamp, the calendar's day grid and hour lines, and every
// relative query follow it — with no change to any file.
//
// Nothing here writes, and an unknown or unset zone is not an error: the device's
// own zone stays the authority (honest degradation). The zone data comes from the
// platform's Intl (the same ICU caveat journal.ts documents for the backend clock
// sample); a zone the platform cannot resolve is refused rather than guessed at.
const OFFSET_FORMAT = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/;

/** Whether `zone` is an IANA zone this platform can resolve. Empty/absent is not a
 *  zone — it means "whichever zone the device is in". O(1)-ish (one formatter).
 *
 *  This is the ONE place a zone name is probed, and the only `try` in this module. Intl
 *  throws for a name it cannot resolve, and ADR 0092 REFUSES such a name rather than
 *  guessing (the device's zone stays the authority). Every reader below asks this first,
 *  so what it reads is a zone the platform has already answered for: a throw after that is
 *  not a refusal but a broken platform read, and it propagates instead of being reported as
 *  an empty answer (I-2/I-9: a failed read is never empty/absent). */
export function validZone(zone: string | null | undefined): zone is string {
  const name = zone?.trim();
  if (!name) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** What the PLATFORM calls a zone's offset at an instant — `GMT+5:30`, `UTC` — the spelling it
 *  uses for a zone that has no name of its own. Taken from Intl rather than assembled from a
 *  literal here, so a label can never disagree with the platform's own reading (and nothing of
 *  ours is UI text). Null when the zone is unresolvable. O(1). */
export function zoneOffsetName(zone: string, instant: Date = new Date()): string | null {
  if (!validZone(zone)) return null;
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" }).formatToParts(instant);
  return parts.find((part) => part.type === "timeZoneName")?.value ?? null;
}

/** The zone's UTC offset in minutes at `instant` (east positive), or null when the
 *  platform cannot resolve the zone. Read from Intl's own short offset, so daylight
 *  saving is the platform's answer rather than a table we would have to maintain. */
export function zoneOffsetMinutes(zone: string, instant: Date = new Date()): number | null {
  const name = zoneOffsetName(zone, instant);
  if (name === null) return null;
  const match = OFFSET_FORMAT.exec(name);
  if (!match) return name.toUpperCase() === "GMT" || name.toUpperCase() === "UTC" ? 0 : null;
  const minutes = Number(match[2]) * 60 + Number(match[3] ?? "0");
  return match[1] === "-" ? -minutes : minutes;
}

/** The zone's short name at `instant` (`CET`, `GMT+1`, `JST`) for a chip or a tooltip,
 *  or null when the platform cannot name it. */
export function zoneAbbreviation(zone: string, instant: Date = new Date()): string | null {
  if (!validZone(zone)) return null;
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" }).formatToParts(instant);
  return parts.find((part) => part.type === "timeZoneName")?.value ?? null;
}

/** `+05:30` / `-08:00` for an offset in minutes — the spelling a zone chip shows when
 *  it needs to be unambiguous (no DST abbreviation ambiguity, e.g. between IST zones). */
export function zoneOffsetText(minutes: number): string {
  const sign = minutes < 0 ? "-" : "+";
  const total = Math.abs(Math.round(minutes));
  return `${sign}${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** The true instant a wall clock names in `zone`: y/m/d plus hour and minute, with the
 *  month ZERO-based as `Date` (and `dates.ts`'s parser) spells it. Null when the zone is
 *  unresolvable.
 *
 *  The offset is looked up twice — at the naive guess and at the corrected instant — because
 *  an offset can change *between* the two across a DST transition: the second pass lands on
 *  the instant whose wall clock there is the one asked for (the standard two-pass
 *  resolution). An hour that does not exist (the gap a spring-forward skips) resolves to the
 *  instant the platform maps it to, and an hour that happens twice (a fall-back) to the first
 *  of the two — the platform's own answers, never a table of ours. O(1) Intl calls. */
export function instantOfWallInZone(y: number, m: number, d: number, hh: number, mm: number, zone: string): number | null {
  if (!validZone(zone)) return null;
  const naive = Date.UTC(y, m, d, hh, mm);
  const first = zoneOffsetMinutes(zone, new Date(naive));
  if (first === null) return null;
  let instant = naive - first * 60_000;
  const second = zoneOffsetMinutes(zone, new Date(instant));
  if (second !== null && second !== first) instant = naive - second * 60_000;
  return instant;
}

/** The wall clock `zone` shows at an instant, with the month ZERO-based as `Date` spells it
 *  (`hourCycle: "h23"`, so midnight reads `00:00` rather than `24:00`). Null when the zone is
 *  unresolvable. O(1). */
export function zoneWallClock(instantMs: number, zone: string): { y: number; m: number; d: number; hh: number; mm: number } | null {
  if (!validZone(zone)) return null;
  if (!Number.isFinite(instantMs)) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(new Date(instantMs));
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? NaN);
  const y = read("year"), m = read("month"), d = read("day"), hh = read("hour"), mm = read("minute");
  if (![y, m, d, hh, mm].every(Number.isFinite)) return null;
  return { y, m: m - 1, d, hh, mm };
}

/** What a zone is CALLED at an instant: its short name (`CET`, `JST`) when the platform has
 *  one, else the platform's own spelling of its offset (`GMT+5:30`), else the name itself.
 *  Never empty. `instantMs` null (a record that names no time) means "as it reads now". O(1). */
export function zoneLabel(zone: string, instantMs: number | null): string {
  const name = zone.trim();
  const given = new Date(instantMs ?? NaN);
  const at = Number.isFinite(given.getTime()) ? given : new Date();
  return zoneAbbreviation(name, at) ?? zoneOffsetName(name, at) ?? name;
}

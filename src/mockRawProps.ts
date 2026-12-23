import { journalTitleForDate } from "./journal";

/** The `key:: value` lines of a raw block body, in order. Shared by the mock backend's
 *  backlink and reference rules; extracted from `mock.ts`, which is an oversized
 *  production file that may not grow (the size ratchet). */
export function propertyLines(raw: string): [string, string][] {
  const out: [string, string][] = [];
  for (const line of raw.split("\n")) {
    const m = /^([A-Za-z0-9_./-]+):: ?(.*)$/.exec(line.trim());
    if (m) out.push([m[1], m[2].trim()]);
  }
  return out;
}

/** ADR 0089: a property whose whole value is an ISO date/time NAMES that day's journal
 *  page, so a record is visible in BOTH places — where it lives, and its day's Linked
 *  References. Only the value shape decides (`at:: 2026-12-14 07:40` is a date value even
 *  when no schema declares the key; a `text` value that is not a whole ISO date/time is
 *  not one). The real backend answers the same rule, so the demo and the app agree. */
export function propertyNamesDay(raw: string, day: string): boolean {
  const wanted = day.trim().toLowerCase();
  for (const [, value] of propertyLines(raw)) {
    const title = journalTitleForDate(value);
    if (title && title.trim().toLowerCase() === wanted) return true;
  }
  return false;
}

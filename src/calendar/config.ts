import { msg, rawText } from "../i18n";
import { backend } from "../backend";
import { graphOwner, readOwned } from "../owned";
import { facetsOf } from "../render/facets";
import { pageHeaderProperties } from "../document";
import { markerQuery } from "../tineKeys";
import { validZone } from "../appZone";
import { DEFAULT_CALENDAR_SOURCES, TAG_SOURCE_PREFIX, type CalendarSource } from "./collector";
import { daysBetween, type DayKey } from "./dates";

/** Which face of the calendar the panel shows (§6.2). Day and timeline are later phases. */
export type CalendarFace = "month" | "week";

/** How urgent a ⚑ deadline is (§6.9): green → amber → red as it approaches. */
export type DeadlineUrgency = "overdue" | "now" | "soon" | "far";

/** The calendar's settings, as the graph declares them (§6.3/§6.6). This is DURABLE,
 *  plain-text configuration — `tine.calendar.*` properties on a marker page — not app-only
 *  state, so the calendar reads the same way on every device that opens the graph (the
 *  plan's decision D1). Every field has a default, so a graph that declares nothing still
 *  gets a working calendar. */
export interface CalendarConfig {
  /** The sources that feed the calendar (§6.3). Null = the graph declares none, so the
   *  panel's built-in defaults apply rather than an empty calendar. */
  sources: readonly CalendarSource[] | null;
  /** The face the panel opens on (§6.6). Null = month. */
  view: CalendarFace | null;
  /** How far recurrence expands forward, in months (§6.5). */
  horizonMonths: number;
  /** The drag grid in minutes (§6.4) — the same grid a resize floors to. */
  snapMinutes: number;
  /** The shortest event a resize may produce, in minutes (§6.4). */
  minMinutes: number;
  /** Whether a week draws its weekend columns (§6.6). */
  weekends: boolean;
  /** How many days before a deadline the ⚑ turns urgent, then due (§6.9). */
  deadline: { soonDays: number; nowDays: number };
  /** The zone the GRID — and the app's clock — reads in (an IANA name, e.g.
   *  `Europe/Berlin`), or null for the device's own zone. It is the app's one clock
   *  authority (src/journal.ts `setGraphZone`), so the day a record is stamped with,
   *  the journal the feed opens and the hour a bar is drawn on all agree; a name the
   *  platform cannot resolve is refused and the device's zone stands. */
  timezone: string | null;
}

export const DEFAULT_SNAP_MINUTES = 15;
export const DEFAULT_MIN_MINUTES = 15;

export const DEFAULT_CALENDAR_CONFIG: CalendarConfig = {
  sources: null,
  view: null,
  horizonMonths: 3,
  snapMinutes: DEFAULT_SNAP_MINUTES,
  minMinutes: DEFAULT_MIN_MINUTES,
  weekends: true,
  deadline: { soonDays: 7, nowDays: 2 },
  timezone: null,
};

/** A bounded integer read from config text, or null when it is not one. Config is written
 *  by hand, so an out-of-range or malformed value is refused (the default stands) rather
 *  than clamped into something the user did not ask for. */
function boundedInt(value: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

/** The `TAG` names in one `tags:` clause, in written order. A `#` prefix is how the graph
 *  writes a tag; the clause may spell them with or without it. */
function tagNames(clause: string): string[] {
  return clause
    .split(/\s+/)
    .map((token) => token.trim().replace(/^#/, ""))
    .filter(Boolean);
}

/** Parse the `sources` line into one SOURCE PER THING TO TOGGLE (§6.3/§6.9), because the
 *  panel's chips turn sources on and off individually: `tags: #Event #Trip` is two sources,
 *  so `#Trip` can be hidden without also hiding `#Event`.
 *
 *  Syntax: `kind: values; kind: values` with `kind` = `task` (states), `tags`, or
 *  `property` (property names). Each clause becomes the ordinary query the panel already
 *  runs for a source — the same operators the rest of the app uses (`(task TODO DOING)`,
 *  `(tag "Event")`, `(property at)`) — so a configured calendar and a hand-written one are
 *  the same query, not two dialects. A clause with no values is refused (it would ask the
 *  engine for "everything"), and an unknown kind is ignored rather than guessed at. */
export function parseCalendarSources(value: string): CalendarSource[] {
  const out: CalendarSource[] = [];
  const seen = new Set<string>();
  for (const rawClause of value.split(";")) {
    const colon = rawClause.indexOf(":");
    if (colon <= 0) continue;
    const kind = rawClause.slice(0, colon).trim().toLowerCase();
    const clause = rawClause.slice(colon + 1).trim();
    if (kind === "task") {
      const states = clause.split(/\s+/).map((token) => token.trim().toUpperCase()).filter(Boolean);
      const source: CalendarSource = {
        id: states.length ? `task:${states.join(" ")}` : "task",
        label: states.length ? rawText(states.join(" ")) : msg("calendar-source-task"),
        query: states.length ? `(task ${states.join(" ")})` : "(task)",
      };
      if (!seen.has(source.id)) { seen.add(source.id); out.push(source); }
    } else if (kind === "tags" || kind === "tag") {
      for (const name of tagNames(clause)) {
        const id = `${TAG_SOURCE_PREFIX}${name}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ id, label: rawText(`#${name}`), query: `(tag ${JSON.stringify(name)})` });
      }
    } else if (kind === "property") {
      for (const name of clause.split(/\s+/).map((token) => token.trim()).filter(Boolean)) {
        const id = `property:${name.toLowerCase()}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ id, label: rawText(`${name}::`), query: `(property ${name})` });
      }
    }
  }
  return out;
}

/** The calendar's settings from a config block's properties, through the ONE property
 *  recognizer (`facetsOf`) — the rule `sheetConfig` follows, so there is no second
 *  `key:: value` scanner to drift. Keys match case-insensitively. */
export function parseCalendarConfig(props: readonly (readonly [string, string])[]): CalendarConfig {
  const config: CalendarConfig = { ...DEFAULT_CALENDAR_CONFIG };
  for (const [rawKey, rawValue] of props) {
    const key = rawKey.trim().toLowerCase();
    const value = rawValue.trim();
    if (key === "tine.calendar.sources") {
      const sources = parseCalendarSources(value);
      if (sources.length) config.sources = sources;
    } else if (key === "tine.calendar.view") {
      const lower = value.toLowerCase();
      if (lower === "month" || lower === "week") config.view = lower;
    } else if (key === "tine.calendar.horizon") {
      const found = /^(\d+)([my])$/.exec(value.toLowerCase());
      const months = found ? Number(found[1]) * (found[2] === "y" ? 12 : 1) : NaN;
      if (Number.isSafeInteger(months) && months >= 1 && months <= 24) config.horizonMonths = months;
    } else if (key === "tine.calendar.snap") {
      const snap = boundedInt(value, 5, 120);
      if (snap !== null) config.snapMinutes = snap;
    } else if (key === "tine.calendar.min_minutes") {
      const least = boundedInt(value, 5, 480);
      if (least !== null) config.minMinutes = least;
    } else if (key === "tine.calendar.weekends") {
      const lower = value.toLowerCase();
      if (lower === "true") config.weekends = true;
      else if (lower === "false") config.weekends = false;
    } else if (key === "tine.calendar.tz" || key === "tine.calendar.timezone") {
      // The zone the whole app reads its clock in (the day a record is stamped with, the
      // journal the feed opens, the grid's hour lines). Only a name this platform can
      // resolve is accepted: a typo leaves the device's own zone in place rather than
      // silently shifting every day by nothing at all.
      if (validZone(value)) config.timezone = value;
    } else if (key === "tine.calendar.deadline_tint") {
      // `7d,2d`: the day count at which the ⚑ turns urgent, then the count at which it is
      // due. Both are day counts and the urgent window must be the wider one; a nonsense
      // pair is refused rather than reordered behind the user's back.
      const parts = value.split(",").map((part) => part.trim().replace(/d$/i, ""));
      if (parts.length === 2) {
        const soon = boundedInt(parts[0], 0, 365);
        const now = boundedInt(parts[1], 0, 365);
        if (soon !== null && now !== null && soon >= now) config.deadline = { soonDays: soon, nowDays: now };
      }
    }
  }
  return config;
}

/** The sources a panel should read: the graph's, or the built-in set when it declares none
 *  — a graph with no calendar config is not an empty calendar. */
export function configSources(config: CalendarConfig): readonly CalendarSource[] {
  return config.sources ?? DEFAULT_CALENDAR_SOURCES;
}

/** How urgent a deadline is, in whole days before it is due — the ⚑'s colour (§6.9).
 *  `daysBetween` counts in the local calendar, so a deadline is "now" for the whole of the
 *  day it falls on, whatever the clock's time. */
export function deadlineUrgency(deadline: DayKey, today: DayKey, tint: CalendarConfig["deadline"]): DeadlineUrgency {
  const days = daysBetween(today, deadline);
  if (days < 0) return "overdue";
  if (days <= tint.nowDays) return "now";
  if (days <= tint.soonDays) return "soon";
  return "far";
}

/** The config's marker property: an ordinary page carrying it (in any accepted spelling) is
 *  the calendar's settings page (§6.3). It is located through the query engine exactly like
 *  the exports and journal-section pages, so renaming it keeps it working and no config key
 *  is written into app state. */
export const CALENDAR_CONFIG_MARKER = "tine.calendar";

/** The property keys this module reads. Exported so the panel's change keys and any future
 *  writer name them once. */
export const CALENDAR_CONFIG_KEYS = [
  "tine.calendar.sources",
  "tine.calendar.view",
  "tine.calendar.horizon",
  "tine.calendar.snap",
  "tine.calendar.min_minutes",
  "tine.calendar.weekends",
  "tine.calendar.deadline_tint",
  // The app's clock zone. Kept in this key list so an edit re-reads the config live; the
  // settings panel's own rows are a bespoke table, so this key adds no row of its own.
  "tine.calendar.tz",
] as const;

/** Whether a block's properties carry a calendar config key — how the settings block is
 *  picked out of its marker page (the page may hold other blocks). */
export function hasCalendarConfig(props: readonly (readonly [string, string])[]): boolean {
  return props.some(([key]) => {
    const lower = key.trim().toLowerCase();
    return lower === CALENDAR_CONFIG_MARKER || CALENDAR_CONFIG_KEYS.some((name) => lower === name);
  });
}

/** Names of the pages marked as the calendar's settings page, from the engine's
 *  page-property index — the same query path the exports page and Today's sections use, so
 *  the settings page is durable plain text found by its marker rather than a name Tine
 *  has to remember. */
export async function locateCalendarSettingsPages(): Promise<string[]> {
  const owner = graphOwner();
  const parsed = await readOwned(owner, backend().parseQuery(markerQuery(CALENDAR_CONFIG_MARKER), "og"));
  if (parsed.kind === "stale") return [];
  const result = await readOwned(owner, backend().queryRun(parsed.value.query, parsed.value.view));
  return result.kind === "current" && result.value.anchor === "page"
    ? result.value.pages.map((page) => page.name).sort((a, b) => a.localeCompare(b))
    : [];
}

/** The calendar's settings as the graph declares them, with the page they came from.
 *
 *  Read from the marker page: its own header properties AND its first block carrying a
 *  `tine.calendar.*` key (the plan's "settings block", §6.3), through the ONE property
 *  recognizer — never a second `key::` scanner. The page's name comes back with the config
 *  so the panel can say WHERE its settings come from. A page that cannot be read, or that
 *  declares nothing, yields the defaults: a broken settings page never takes the calendar
 *  down with it. */
export async function readCalendarConfig(): Promise<{ config: CalendarConfig; page: string | null }> {
  const owner = graphOwner();
  let pages: string[];
  try {
    pages = await locateCalendarSettingsPages();
  } catch {
    return { config: DEFAULT_CALENDAR_CONFIG, page: null };
  }
  for (const name of pages) {
    try {
      const page = await readOwned(owner, backend().getPage(name, "page"));
      if (page.kind === "stale" || !page.value) continue;
      const format = page.value.format === "org" ? "org" : "md";
      // A page's own header goes through the page-property answerer, never a second
      // `key::` reader (pageProperties.guard).
      const props: [string, string][] = pageHeaderProperties(page.value);
      let found = false;
      for (const block of page.value.blocks) {
        const blockProps = facetsOf(block.raw, format).properties;
        if (!hasCalendarConfig(blockProps)) continue;
        for (const [key, value] of blockProps) {
          if (key.trim().toLowerCase().startsWith(CALENDAR_CONFIG_MARKER)) props.push([key, value]);
        }
        found = true;
        break;
      }
      if (found || props.length) return { config: parseCalendarConfig(props), page: name };
    } catch {
      // A page that cannot be read is skipped, not fatal: another marked page may answer.
    }
  }
  return { config: DEFAULT_CALENDAR_CONFIG, page: null };
}

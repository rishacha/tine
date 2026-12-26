import { createEffect, createMemo, createResource, createSignal } from "solid-js";
import { backend } from "../backend";
import { changedAny } from "../changeKeys";
import { graphOwner, latestOwner, readOwned } from "../owned";
import { readLatestOr, readOr } from "../resourceRead";
import { referenceKey, referenceRevision } from "../referenceKeys";
import { sheetSourceRows } from "../sheet/sheetRows";
import { markerChangeKeys } from "../tineKeys";
import { setGraphZone } from "../journal";
import type { RefGroup } from "../types";
import { calendarEvents, mergeCalendarEvents, type CalendarEvent, type CalendarSource } from "./collector";
import {
  CALENDAR_CONFIG_KEYS, CALENDAR_CONFIG_MARKER, DEFAULT_CALENDAR_CONFIG, configSources, readCalendarConfig, type CalendarConfig,
} from "./config";

/** What one collection run produced: the merged events, the answer groups the change key
 *  needs (`referenceRevision`, so an edit to a shown block refreshes the view), and the
 *  first source that could not answer — shown, never hidden. */
interface Collected {
  events: CalendarEvent[];
  groups: RefGroup[];
  failed: string | null;
}

/** The graph's calendar, read through the query path (ADR 0030/0084): the settings page it
 *  declares (§6.3), the sources, the per-session hide set, and the merged events. This is
 *  the ONE pipeline both calendar surfaces share — the sidebar panel (`CalendarPane`) and a
 *  journal page's Week/Month faces (`JournalCalendar`) — so a month drawn on a page and the
 *  same month drawn in the sidebar can never disagree about membership, and neither can a
 *  configured source mean two different queries. */
export interface GraphCalendar {
  config: () => CalendarConfig;
  /** The page the settings came from, or null for the built-in defaults. */
  settingsPage: () => string | null;
  sources: () => readonly CalendarSource[];
  hidden: () => ReadonlySet<string>;
  /** Hide or show one source for this session only — never a preference written to a note. */
  toggleSource: (id: string) => void;
  events: () => CalendarEvent[];
  failed: () => string | null;
}

export function createGraphCalendar(): GraphCalendar {
  // The graph's calendar settings (§6.3). Re-read when the marker page or any
  // `tine.calendar.*` property changes — the config is plain text in the notes, so its own
  // keys are its dependencies, exactly like the marker pages the app reads elsewhere.
  const configKey = createMemo(() => changedAny([
    ...markerChangeKeys(CALENDAR_CONFIG_MARKER),
    ...CALENDAR_CONFIG_KEYS.map((key) => `prop:${key}`),
  ]));
  const configResource = createResource(configKey, () => readCalendarConfig());
  const settings = () => readLatestOr(configResource[0], undefined, "calendar");
  const config = () => settings()?.config ?? DEFAULT_CALENDAR_CONFIG;
  // The graph's declared zone is the app's CLOCK, not a calendar view option: applying it here
  // — the one place the config is read — puts journal membership, a new block's `at::` stamp,
  // the grid's hour lines and every relative query on the same zone at once (src/journal.ts).
  // Null (or an unresolvable name) leaves the device's own zone in charge.
  createEffect(() => setGraphZone(config().timezone));

  // Sources (§6.3): what the graph declares, or the built-in set. A chip hides a source for
  // this session only — the plan's "per-source toggle chips ... without editing the config"
  // — so nothing here writes a preference into the notes.
  const [hidden, setHidden] = createSignal<ReadonlySet<string>>(new Set());
  const sources = createMemo(() => configSources(config()));
  const toggleSource = (id: string) =>
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const owners = {};
  // Re-read when the graph changes: `referenceRevision` watches the answers' own members,
  // so an edit to a shown block refreshes the calendar without any index of its own. The
  // source list is part of the key too: hiding a chip changes what has to be queried.
  const dependency = referenceRevision(() => referenceKey("calendar", "sources"));
  const sourceKey = createMemo(() => sources().map((source) => `${source.id}:${source.query}`).join("|"));
  const resource = createResource(
    () => `${dependency.revision()}|${sourceKey()}`,
    async (): Promise<Collected> => {
      const owner = latestOwner(owners, "calendar", graphOwner());
      const events: CalendarEvent[] = [];
      const groups: RefGroup[] = [];
      let failed: string | null = null;
      for (const source of sources()) {
        // A hidden source is not queried at all.
        if (hidden().has(source.id)) continue;
        try {
          const reading = await readOwned(owner, backend().parseQuery(source.query, "macro_query"));
          if (reading.kind === "stale") continue;
          const run = await readOwned(owner, backend().queryRun(reading.value.query, reading.value.view));
          if (run.kind === "stale") continue;
          const diagnostic = (run.value.diagnostics ?? []).find((item) => !item.disabled);
          if (diagnostic) {
            failed = diagnostic.message;
            continue;
          }
          // `groups` exists only for a block-anchored result (the tag table reads it the
          // same way): a page-anchored answer contributes no rows to a calendar.
          const answerGroups = run.value.anchor === "block" ? run.value.groups : [];
          groups.push(...answerGroups);
          events.push(...calendarEvents(sheetSourceRows("query", "", answerGroups), source));
        } catch (error) {
          failed = error instanceof Error ? error.message : String(error);
        }
      }
      return { events: mergeCalendarEvents(events), groups, failed };
    },
  );
  createEffect(() => {
    const ready = readOr(resource[0], undefined, "calendar");
    if (ready) dependency.remember(ready.groups);
  });

  const answer = () => readLatestOr(resource[0], undefined, "calendar");
  return {
    config,
    settingsPage: () => settings()?.page ?? null,
    sources,
    hidden,
    toggleSource,
    events: () => answer()?.events ?? [],
    failed: () => answer()?.failed ?? null,
  };
}

import { For, Match, Show, Suspense, Switch, createEffect, createMemo, createResource, createSignal, type JSX } from "solid-js";
import { backend } from "../backend";
import { graphOwner, latestOwner, readOwned } from "../owned";
import { readLatestOr, readOr } from "../resourceRead";
import { referenceKey, referenceRevision } from "../referenceKeys";
import { changedAny } from "../changeKeys";
import { activeLocale, render, t } from "../i18n";
import { openPage } from "../router";
import { firstDayOfWeek } from "../ui";
import { localDateFromDayKey } from "../journal";
import { pushToast } from "../toasts";
import { markerChangeKeys } from "../tineKeys";
import { sheetSourceRows } from "../sheet/sheetRows";
import { openQueryResult } from "../components/QueryResultTask";
import type { RefGroup } from "../types";
import { calendarEvents, mergeCalendarEvents, type CalendarEvent } from "./collector";
import {
  CALENDAR_CONFIG_KEYS, CALENDAR_CONFIG_MARKER, DEFAULT_CALENDAR_CONFIG, configSources, readCalendarConfig, type CalendarFace,
} from "./config";
import { addDays, addMonths, CALENDAR_HOUR_PX, cursorOf, cursorStartKey, dayPageTitle, monthGrid, monthTitle, todayKey, weekDays, weekTitle, type DayKey } from "./dates";
import type { DragPlan, Slot } from "./drag";
import { commitTimeEdit } from "./gesture";
import { MonthView } from "./MonthView";
import { CalendarQuickCreate } from "../components/CalendarQuickCreate";
import { WeekView } from "./WeekView";
import { closeCalendarPanel } from "./panel";
import "./calendar.css";

interface Collected {
  events: CalendarEvent[];
  groups: RefGroup[];
  /** The first query that could not answer, if any — shown, never hidden. */
  failed: string | null;
}

/** The calendar panel (phase 3.1, live since 3.8): a month or a week of everything the
 *  notes record, read through the query path, with period stepping, a today jump, a view
 *  switch, one click through to the block, panel settings from the graph's own config
 *  (§6.3/§6.6), quick-create on an empty slot (§3.7), and drag/resize that rewrites only
 *  the time property as one undoable edit (§6.4). */
export function CalendarPane(): JSX.Element {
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

  const [faceOverride, setFaceOverride] = createSignal<CalendarFace | null>(null);
  const face = (): CalendarFace => faceOverride() ?? config().view ?? "month";
  // One anchor day drives both faces: the month derives its cursor from it and the week
  // derives its seven days, so switching views never jumps to a different period.
  const [anchor, setAnchor] = createSignal<DayKey>(todayKey());
  const cursor = () => cursorOf(anchor());
  const days = createMemo(() => {
    const week = weekDays(anchor(), firstDayOfWeek());
    // "Show weekends: off" (§6.6) drops Saturday and Sunday from the WEEK face only: a
    // month grid keeps its seven columns, and no item is ever deleted.
    return config().weekends ? week : week.filter((day) => {
      const weekday = localDateFromDayKey(day).getDay();
      return weekday !== 0 && weekday !== 6;
    });
  });
  const title = () => (face() === "month" ? monthTitle(cursor(), activeLocale()) : weekTitle(days(), activeLocale()));
  const step = (delta: number) =>
    setAnchor((current) => (face() === "month" ? cursorStartKey(addMonths(cursorOf(current), delta)) : addDays(current, delta * 7)));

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

  const [create, setCreate] = createSignal<Slot | null>(null);
  const [settingsOpen, setSettingsOpen] = createSignal(false);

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
  const events = () => answer()?.events ?? [];
  const gridKeys = createMemo(() =>
    face() === "month" ? monthGrid(cursor(), { weekStart: firstDayOfWeek() }).map((cell) => cell.key) : days());
  // An item counts as visible when it touches any day the grid draws — a span that began
  // in the previous month and ends in this one still shows.
  const visible = createMemo(() => {
    const keys = gridKeys();
    if (keys.length === 0) return [];
    const from = keys[0];
    const to = keys[keys.length - 1];
    return events().filter((event) => event.start <= to && event.end >= from);
  });

  const writePlan = (event: CalendarEvent, plan: DragPlan) => {
    // The write goes through the document layer's guarded property writer, so a read-only
    // page or a rejected save leaves the note alone — and the view, which renders from the
    // store, then shows the store's own answer rather than the ghost (§6.4).
    if (!commitTimeEdit(event, plan)) pushToast(t("calendar-write-refused"), "error");
  };
  const openItem = (event: CalendarEvent, e: MouseEvent) => openQueryResult(event.row, e);
  const openDay = (key: DayKey) => openPage(dayPageTitle(key), "journal");

  const settingRows = createMemo(() => [
    { key: "calendar-settings-view", value: face() === "month" ? t("calendar-view-month") : t("calendar-view-week") },
    { key: "calendar-settings-horizon", value: `${config().horizonMonths}` },
    { key: "calendar-settings-snap", value: `${config().snapMinutes}` },
    { key: "calendar-settings-min", value: `${config().minMinutes}` },
    { key: "calendar-settings-weekends", value: config().weekends ? t("calendar-settings-on") : t("calendar-settings-off") },
    { key: "calendar-settings-tint", value: `${config().deadline.soonDays} → ${config().deadline.nowDays}` },
  ] as const);

  return (
    <div class="calendar-pane" data-calendar-pane aria-label={t("calendar-panel-title")}>
      <div class="calendar-head">
        <button type="button" class="calendar-nav" title={t("calendar-previous-period")} onClick={() => step(-1)}>‹</button>
        <span class="calendar-title" data-calendar-title>{title()}</span>
        <button type="button" class="calendar-nav" title={t("calendar-next-period")} onClick={() => step(1)}>›</button>
        <button type="button" class="calendar-today" onClick={() => setAnchor(todayKey())}>{t("calendar-today")}</button>
        <span class="calendar-faces" role="group" aria-label={t("calendar-view-label")}>
          <button
            type="button"
            class="calendar-face"
            classList={{ "calendar-face-active": face() === "month" }}
            aria-pressed={face() === "month"}
            data-calendar-face="month"
            onClick={() => setFaceOverride("month")}
          >
            {t("calendar-view-month")}
          </button>
          <button
            type="button"
            class="calendar-face"
            classList={{ "calendar-face-active": face() === "week" }}
            aria-pressed={face() === "week"}
            data-calendar-face="week"
            onClick={() => setFaceOverride("week")}
          >
            {t("calendar-view-week")}
          </button>
        </span>
        <button
          type="button"
          class="calendar-gear"
          title={t("calendar-settings-open")}
          aria-label={t("calendar-settings-open")}
          aria-expanded={settingsOpen()}
          data-calendar-settings-toggle
          onClick={() => setSettingsOpen((open) => !open)}
        >
          ⚙
        </button>
        <button type="button" class="calendar-close" title={t("calendar-close")} aria-label={t("calendar-close")} onClick={closeCalendarPanel}>×</button>
      </div>
      <div class="calendar-sources" role="group" aria-label={t("calendar-sources-label")}>
        <For each={sources()}>
          {(source) => (
            <button
              type="button"
              class="calendar-source"
              classList={{ "calendar-source-off": hidden().has(source.id) }}
              aria-pressed={!hidden().has(source.id)}
              data-calendar-source={source.id}
              onClick={() => toggleSource(source.id)}
            >
              {render(source.label)}
            </button>
          )}
        </For>
      </div>
      <Show when={settingsOpen()}>
        <div class="calendar-settings" role="dialog" aria-label={t("calendar-settings-label")} data-calendar-settings>
          <div class="calendar-settings-source">
            {settings()?.page
              ? t("calendar-settings-from", { page: settings()?.page ?? "" })
              : t("calendar-settings-defaults")}
          </div>
          <For each={settingRows()}>
            {(row) => (
              <div class="calendar-settings-row">
                <span class="calendar-settings-key">{t(row.key)}</span>
                <span class="calendar-settings-value">{row.value}</span>
              </div>
            )}
          </For>
          <p class="calendar-settings-help">{t("calendar-settings-help")}</p>
        </div>
      </Show>
      <Show when={answer()?.failed}>
        {(message) => <p class="calendar-failure">{t("calendar-source-failed", { message: message() })}</p>}
      </Show>
      <Show when={create()}>
        {(slot) => <CalendarQuickCreate slot={slot()} onCreated={() => setCreate(null)} onCancel={() => setCreate(null)} />}
      </Show>
      <Suspense fallback={<div class="calendar-loading" />}>
        <Show
          when={visible().length > 0}
          fallback={<p class="calendar-empty">{face() === "month" ? t("calendar-empty") : t("calendar-empty-week")}</p>}
        >
          <Switch>
            <Match when={face() === "month"}>
              <MonthView
                cursor={cursor()}
                events={events()}
                locale={activeLocale()}
                // The graph's own first day of week (config.edn `:start-of-week`), the same
                // answerer the date pickers use — one week frame, not two.
                weekStart={firstDayOfWeek()}
                today={todayKey()}
                tint={config().deadline}
                onOpenDay={openDay}
                onOpenEvent={openItem}
                onGesture={writePlan}
                onEmptySlot={setCreate}
              />
            </Match>
            <Match when={face() === "week"}>
              <WeekView
                days={days()}
                events={events()}
                locale={activeLocale()}
                today={todayKey()}
                tint={config().deadline}
                snapMinutes={config().snapMinutes}
                minMinutes={config().minMinutes}
                hourPx={CALENDAR_HOUR_PX}
                onOpenDay={openDay}
                onOpenEvent={openItem}
                onGesture={writePlan}
                onEmptySlot={setCreate}
              />
            </Match>
          </Switch>
        </Show>
      </Suspense>
    </div>
  );
}



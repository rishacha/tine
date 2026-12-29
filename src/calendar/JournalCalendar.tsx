import { For, Match, Show, Suspense, Switch, createMemo, createSignal, type JSX } from "solid-js";
import { activeLocale, t } from "../i18n";
import { internalLinkDest } from "../linkGesture";
import { pushToast } from "../toasts";
import { firstDayOfWeek } from "../ui";
import { localDateFromDayKey, localDayKey, parseJournalTitle } from "../journal";
import { openQueryResult, queryResultTarget } from "../components/QueryResultTask";
import { CalendarQuickCreate } from "../components/CalendarQuickCreate";
import type { FeedPage } from "../document";
import type { CalendarEvent } from "./collector";
import { addDays, addMonths, CALENDAR_HOUR_PX, cursorOf, cursorStartKey, monthTitle, todayKey, weekDays, weekTitle, type DayKey } from "./dates";
import type { DragPlan, Slot } from "./drag";
import { commitTimeEdit } from "./gesture";
import { createGraphCalendar } from "./graphEvents";
import { openJournalDay } from "./journalView";
import { MonthView } from "./MonthView";
import { CalendarSourceChip } from "./SourceChip";
import { WeekView } from "./WeekView";
import "./calendar.css";

/** The journal day page's WEEK and MONTH faces (ADR 0091): the graph's whole calendar on the
 *  page instead of in the sidebar. Its events come through the SAME pipeline the panel uses
 *  (`./graphEvents`), so a month drawn here and the same month beside the outline can never
 *  disagree about membership (ADR 0030).
 *
 *  The PAGE is the anchor: opening 2026-12-15 and choosing Week shows THAT week, choosing
 *  Month shows December 2026. Stepping a period is page-side view state, exactly like the
 *  panel's, so browsing never rewrites the URL; a day head or a day cell is the way to a
 *  different day's journal page. The page's own day carries a "you are here" ring while it
 *  is on screen.
 *
 *  Because the blocks these faces draw live on OTHER days — not the one this page's outline
 *  holds — a chip OPENS its block rather than editing it (typing a block's text is the Day
 *  face's job, where a real editor sits beneath the grid), and an empty slot quick-creates
 *  through the panel's own writer (§3.7/§6.4). Loaded lazily with the Day face: an Outline
 *  view still pulls in no calendar code. */
export function JournalCalendar(props: { page: FeedPage; face: () => "week" | "month" }): JSX.Element {
  const calendar = createGraphCalendar();
  const config = calendar.config;

  // The page's own day is the anchor. `stepped` is a local override, so browsing a period
  // never rewrites the page you are on; it starts at null (i.e. the page's own day).
  const pageDay = createMemo<DayKey>(() => {
    const date = parseJournalTitle(props.page.name);
    return date ? localDayKey(date) : todayKey();
  });
  const [stepped, setStepped] = createSignal<DayKey | null>(null);
  const anchor = () => stepped() ?? pageDay();
  const cursor = () => cursorOf(anchor());
  const days = createMemo(() => {
    const week = weekDays(anchor(), firstDayOfWeek());
    // "Show weekends: off" (§6.6) drops Saturday and Sunday from the WEEK face only — the
    // same rule the panel follows, so the two agree about the week's shape.
    return config().weekends ? week : week.filter((day) => {
      const weekday = localDateFromDayKey(day).getDay();
      return weekday !== 0 && weekday !== 6;
    });
  });
  const title = () => (props.face() === "month" ? monthTitle(cursor(), activeLocale()) : weekTitle(days(), activeLocale()));
  const step = (delta: number) => {
    const from = anchor();
    setStepped(props.face() === "month" ? cursorStartKey(addMonths(cursorOf(from), delta)) : addDays(from, delta * 7));
  };

  const [create, setCreate] = createSignal<Slot | null>(null);
  const writePlan = (event: CalendarEvent, plan: DragPlan) => {
    // The same guarded time write the panel uses (§6.4): the store's own answer redraws the
    // grid, so the ghost is never shown as truth.
    if (!commitTimeEdit(event, plan)) pushToast(t("calendar-write-refused"), "error");
  };
  // A chip OPENS its block: it lives on another day's page, so there is no editor here to
  // start (ADR 0091 — a block's text is typed in the Day face, where its editor renders).
  // Changing the page is NOT enough: the face is session state that survives the jump, so
  // landing on the day while still in Month would re-draw the same grid — the block nowhere
  // in sight. A journal chip therefore takes the SAME jump a SCHEDULED/DEADLINE chip takes
  // (`openJournalDay`): that day's Day face, with the block revealed and flashed.
  // Where a chip's jump LANDS: the page the block actually lives on when that names a day —
  // that is where the reveal can find it — else the day the chip itself stands for. The two
  // differ when a block's date names another day than its home page; the chip still opens the
  // BLOCK (ADR 0091), which is the home page.
  const blockDay = (event: CalendarEvent): DayKey => {
    const home = parseJournalTitle(event.row.page);
    return home ? localDayKey(home) : event.start;
  };
  const openItem = (event: CalendarEvent, e: MouseEvent) => {
    if (internalLinkDest(e) === "default" && queryResultTarget(event.row).pageKind === "journal") {
      e.stopPropagation();
      openJournalDay(blockDay(event), event.id);
      return;
    }
    openQueryResult(event.row, e);
  };
  // A day head or a day number leads to another day's journal — and the same rule holds: it
  // must land ON that day, not leave the grid it was clicked from behind.
  const openDay = (key: DayKey) => openJournalDay(key);

  return (
    <div class="journal-calendar" data-journal-calendar={props.face()}>
      <div class="calendar-head">
        <button type="button" class="calendar-nav" title={t("calendar-previous-period")} onClick={() => step(-1)}>‹</button>
        <span class="calendar-title" data-journal-calendar-title>{title()}</span>
        <button type="button" class="calendar-nav" title={t("calendar-next-period")} onClick={() => step(1)}>›</button>
        <button type="button" class="calendar-today" onClick={() => setStepped(todayKey())}>{t("calendar-today")}</button>
      </div>
      <div class="calendar-sources" role="group" aria-label={t("calendar-sources-label")}>
        <For each={calendar.sources()}>
          {(source) => (
            <CalendarSourceChip
              source={source}
              hidden={calendar.hidden().has(source.id)}
              onToggle={() => calendar.toggleSource(source.id)}
            />
          )}
        </For>
      </div>
      <Show when={calendar.failed()}>
        {(message) => <p class="calendar-failure">{t("calendar-source-failed", { message: message() })}</p>}
      </Show>
      <Show when={create()}>
        {(slot) => <CalendarQuickCreate slot={slot()} onCreated={() => setCreate(null)} onCancel={() => setCreate(null)} />}
      </Show>
      {/* The grid is ALWAYS drawn, empty days included: unlike the read-only panel, every
          cell here is a create target (a click quick-creates), so hiding an empty period
          would hide the very affordance this surface exists for. */}
      <Suspense fallback={<div class="calendar-loading" />}>
        <Switch>
          <Match when={props.face() === "month"}>
            <MonthView
              cursor={cursor()}
              events={calendar.events()}
              locale={activeLocale()}
              weekStart={firstDayOfWeek()}
              today={todayKey()}
              focus={pageDay()}
              tint={config().deadline}
              onOpenDay={openDay}
              onOpenEvent={openItem}
              onGesture={writePlan}
              onEmptySlot={setCreate}
            />
          </Match>
          <Match when={props.face() === "week"}>
            <WeekView
              days={days()}
              events={calendar.events()}
              locale={activeLocale()}
              today={todayKey()}
              focus={pageDay()}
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
      </Suspense>
    </div>
  );
}

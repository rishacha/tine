import { Show, createEffect, createMemo, onCleanup, type JSX } from "solid-js";
import { activeLocale, rawText, t } from "../i18n";
import { openPage } from "../router";
import { pushToast } from "../toasts";
import { localDayKey, parseJournalTitle } from "../journal";
import type { FeedPage } from "../document";
import { openQueryResult } from "../components/QueryResultTask";
import { BlockList } from "../components/BlockList";
import { startEditing } from "../editorController";
import { pageDayEvents, eventsByDay, mergeCalendarEvents, type CalendarEvent, type CalendarSource } from "./collector";
import { DEFAULT_CALENDAR_CONFIG } from "./config";
import { createGraphCalendar } from "./graphEvents";
import { CALENDAR_HOUR_PX, dayPageTitle, todayKey, type DayKey } from "./dates";
import { commitTimeEdit } from "./gesture";
import { createSlotBlock } from "./create";
import { journalRevealBlock, setJournalRevealBlock } from "./journalView";
import { requestFrame } from "../windowRealm";
import { WeekView } from "./WeekView";
import type { DragPlan, Slot } from "./drag";
import "./calendar.css";

/** The journal day page's CALENDAR face (ADR 0091): the day's items, one list. Its events are
 *  the page's OWN roots — the day is their home, so the Day face and the Outline can never
 *  disagree about membership — UNION the graph's projections onto that day (ADR 0088/0089),
 *  read through the same `./graphEvents` pipeline the Week/Month faces and the sidebar panel
 *  use, so a day cannot disagree with the week it sits in. One block is one chip either way
 *  (`mergeCalendarEvents`). It has two halves, one list: a **time grid** (timed blocks on
 *  their hour line, untimed ones in the all-day/Notes band, both draggable — a drop rewrites
 *  only the time property, §6.4) and, below it, the day's blocks as a **real editable
 *  outline**, so a day is both a schedule and a record. A click on an empty slot creates a
 *  block at that time and focuses its editor; a click on a chip of THIS page edits that
 *  block's text in the list (a modifier navigates), while a chip projected from elsewhere
 *  opens its block, exactly as a Week/Month chip does. Loaded lazily: an Outline view pulls
 *  in no calendar code. */
export function JournalDayCalendar(props: { page: FeedPage; roots: () => readonly string[] }): JSX.Element {
  // The graph's calendar, through the ONE pipeline the panel and the Week/Month faces read
  // (`./graphEvents`), so the projections onto this day — a due ⚑, a span, a record dated
  // today but homed elsewhere (ADR 0088/0089) — arrive under the same membership rules.
  const calendar = createGraphCalendar();
  const day = createMemo<DayKey>(() => {
    const date = parseJournalTitle(props.page.name);
    return date ? localDayKey(date) : todayKey();
  });
  const pageIds = createMemo(() => new Set(props.roots()));
  const ownEvents = createMemo<CalendarEvent[]>(() => {
    // Every row resolves to the page's own live block (`resolveResultRow` reads `node(id)`),
    // and the source label is the page's own name — user data, never a hardcoded string.
    // `pageDayEvents` keeps the page's undated notes (its own day is their home) rather than
    // dropping them the way a query row would.
    const source: CalendarSource = { id: "journal", label: rawText(props.page.name), query: "" };
    return pageDayEvents(props.roots().map((id) => ({ id, page: props.page.name, kind: "journal" as const })), day(), source);
  });
  // The page's own answer comes FIRST, so a block both halves name keeps the row this page
  // holds — its live node, its own source label — and the merge drops the duplicate.
  const events = createMemo<CalendarEvent[]>(() => {
    const onDay = eventsByDay(calendar.events(), [day()]).get(day()) ?? [];
    return mergeCalendarEvents([...ownEvents(), ...onDay]);
  });
  const config = DEFAULT_CALENDAR_CONFIG;

  // Reveal the block a SCHEDULED/DEADLINE chip jumped here for (ADR 0091): scroll its chip into
  // view and flash it once, so the jump lands ON the block rather than somewhere in the day.
  // The graph pipeline and the page's own blocks settle asynchronously, so retry a bounded
  // number of frames and then give up — never a stale flash on a later visit.
  let container: HTMLDivElement | undefined;
  createEffect(() => {
    const id = journalRevealBlock();
    if (!id) return;
    let cancelled = false;
    let tries = 0;
    let cancel: (() => void) | null = null;
    const tick = () => {
      if (cancelled) return;
      const chip = container
        ? [...container.querySelectorAll<HTMLElement>("[data-calendar-item]")].find((el) => el.dataset.calendarItem === id)
        : undefined;
      if (chip) {
        chip.scrollIntoView({ block: "center", behavior: "smooth" });
        chip.classList.add("calendar-item-flash");
        window.setTimeout(() => chip.classList.remove("calendar-item-flash"), 1400);
        setJournalRevealBlock(null);
        return;
      }
      if (tries++ < 120) cancel = requestFrame(container, tick);
      else setJournalRevealBlock(null);
    };
    cancel = requestFrame(container, tick);
    onCleanup(() => { cancelled = true; cancel?.(); });
  });

  const writePlan = (event: CalendarEvent, plan: DragPlan) => {
    // The same guarded time write the calendar panel uses (§6.4): the store's own answer
    // redraws the grid, so the ghost is never shown as truth.
    if (!commitTimeEdit(event, plan)) pushToast(t("calendar-write-refused"), "error");
  };
  // A click on a chip of THIS page EDITS that block (ADR 0091): its real editor opens in the
  // list below, so the calendar is where you type. A modifier still navigates — a tab, the
  // sidebar — which is the sheet's own click/edit split, INVERTED here because this is an
  // editing surface, not a viewer. A projected chip names a block that lives on ANOTHER page,
  // where no editor for it exists here, so it opens its block like a Week/Month chip.
  const openItem = (event: CalendarEvent, e: MouseEvent) => {
    if (e.shiftKey || e.ctrlKey || e.metaKey || !pageIds().has(event.id)) openQueryResult(event.row, e);
    else startEditing(event.id, 0, null, "main");
  };
  const openDay = (key: DayKey) => openPage(dayPageTitle(key), "journal");
  // A click on an empty slot CREATES a block at that time and focuses its editor, so the
  // click truly starts typing (ADR 0091) — the new block lands in the list below.
  const createAt = async (slot: Slot) => {
    const id = await createSlotBlock(slot);
    if (id) startEditing(id, 2, null, "main");
    else pushToast(t("calendar-create-failed"), "error");
  };

  return (
    <div class="journal-day-calendar" data-journal-day-calendar ref={container}>
      {/* A source that could not answer is SHOWN, never hidden (the pipeline's own rule). */}
      <Show when={calendar.failed()}>
        {(message) => <p class="calendar-failure">{t("calendar-source-failed", { message: message() })}</p>}
      </Show>
      {/* The time grid is the calendar; the list below is the SAME blocks, editable, so a
          day is both a schedule and a record from one list (ADR 0091). */}
      <WeekView
        days={[day()]}
        events={events()}
        locale={activeLocale()}
        today={todayKey()}
        tint={config.deadline}
        snapMinutes={config.snapMinutes}
        minMinutes={config.minMinutes}
        hourPx={CALENDAR_HOUR_PX}
        onOpenDay={openDay}
        onOpenEvent={openItem}
        onGesture={writePlan}
        onEmptySlot={createAt}
      />
      <div class="journal-day-list" data-journal-day-list>
        <BlockList ids={props.roots()} />
      </div>
    </div>
  );
}

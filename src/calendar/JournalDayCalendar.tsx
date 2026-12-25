import { createMemo, type JSX } from "solid-js";
import { activeLocale, rawText, t } from "../i18n";
import { openPage } from "../router";
import { pushToast } from "../toasts";
import { localDayKey, parseJournalTitle } from "../journal";
import type { FeedPage } from "../document";
import { openQueryResult } from "../components/QueryResultTask";
import { BlockList } from "../components/BlockList";
import { startEditing } from "../editorController";
import { pageDayEvents, type CalendarEvent, type CalendarSource } from "./collector";
import { DEFAULT_CALENDAR_CONFIG } from "./config";
import { CALENDAR_HOUR_PX, dayPageTitle, todayKey, type DayKey } from "./dates";
import { commitTimeEdit } from "./gesture";
import { createSlotBlock } from "./create";
import { WeekView } from "./WeekView";
import type { DragPlan, Slot } from "./drag";
import "./calendar.css";

/** The journal day page's CALENDAR face (ADR 0091): the SAME blocks the Outline shows. Its
 *  events come from the page's OWN roots — the day is their home — not from a query, so the
 *  Day face and the Outline can never disagree about membership. It has two halves, one
 *  list: a **time grid** (timed blocks on their hour line, untimed ones in the all-day/Notes
 *  band, both draggable — a drop rewrites only the time property, §6.4) and, below it, the
 *  day's blocks as a **real editable outline**, so a day is both a schedule and a record.
 *  A click on an empty slot creates a block at that time and focuses its editor; a click on
 *  a chip edits that block's text in the list (a modifier navigates) — the calendar is where
 *  you type. Loaded lazily: an Outline view pulls in no calendar code. */
export function JournalDayCalendar(props: { page: FeedPage; roots: () => readonly string[] }): JSX.Element {
  const day = createMemo<DayKey>(() => {
    const date = parseJournalTitle(props.page.name);
    return date ? localDayKey(date) : todayKey();
  });
  const events = createMemo<CalendarEvent[]>(() => {
    // Every row resolves to the page's own live block (`resolveResultRow` reads `node(id)`),
    // and the source label is the page's own name — user data, never a hardcoded string.
    // `pageDayEvents` keeps the page's undated notes (its own day is their home) rather than
    // dropping them the way a query row would.
    const source: CalendarSource = { id: "journal", label: rawText(props.page.name), query: "" };
    return pageDayEvents(props.roots().map((id) => ({ id, page: props.page.name, kind: "journal" as const })), day(), source);
  });
  const config = DEFAULT_CALENDAR_CONFIG;

  const writePlan = (event: CalendarEvent, plan: DragPlan) => {
    // The same guarded time write the calendar panel uses (§6.4): the store's own answer
    // redraws the grid, so the ghost is never shown as truth.
    if (!commitTimeEdit(event, plan)) pushToast(t("calendar-write-refused"), "error");
  };
  // A click on a chip EDITS that block (ADR 0091): its real editor opens in the list below,
  // so the calendar is where you type. A modifier still navigates — a tab, the sidebar —
  // which is the sheet's own click/edit split, INVERTED here because this is an editing
  // surface, not a viewer.
  const openItem = (event: CalendarEvent, e: MouseEvent) => {
    if (e.shiftKey || e.ctrlKey || e.metaKey) openQueryResult(event.row, e);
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
    <div class="journal-day-calendar" data-journal-day-calendar>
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

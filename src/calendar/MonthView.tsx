import { For, Show, createMemo, type JSX } from "solid-js";
import { t } from "../i18n";
import { CalendarItem } from "./CalendarItem";
import { CalendarPreview } from "./CalendarPreview";
import { deadlineFlags, dueOnly, eventsByDay, type CalendarEvent } from "./collector";
import { deadlineUrgency, type DeadlineUrgency } from "./config";
import { monthSlotAt, type DragPlan, type Slot } from "./drag";
import { createCalendarGesture } from "./gesture";
import { CHIPS_PER_DAY, dayNumber, monthGrid, weekdayHeads, type DayKey, type MonthCursor, type WeekStart } from "./dates";

/** The month face of the calendar (phase 3.2, live since 3.8): a six-by-seven grid that is
 *  always six rows tall, so switching months never changes the panel's height. Each cell
 *  shows its day number (which opens that day's journal page), a ⚑ flag per item DUE that
 *  day (§6.9 — a deadline is its own fact, not the item's day), and up to `CHIPS_PER_DAY`
 *  items, then counts the rest — a day with twenty records must not push the grid apart.
 *  Chips are DRAGGED across days, and a span's edges resize by whole days (§6.4). */
export function MonthView(props: {
  cursor: MonthCursor;
  events: readonly CalendarEvent[];
  locale: string;
  weekStart?: WeekStart;
  /** Today, the reference the ⚑ tints count from. */
  today: DayKey;
  /** A day to mark as "you are here" — a journal page's own day when its Month face is
   *  shown (ADR 0091). Absent for the sidebar panel, which has no page to anchor to. */
  focus?: DayKey;
  /** How many days before a deadline the flag turns urgent, then due. */
  tint: { soonDays: number; nowDays: number };
  onOpenDay: (key: DayKey) => void;
  onOpenEvent: (event: CalendarEvent, e: MouseEvent) => void;
  /** Write a gesture's plan (§6.4). */
  onGesture: (event: CalendarEvent, plan: DragPlan) => void;
  /** A click on an empty cell: quick-create on that day (§6.4/§3.7). */
  onEmptySlot: (slot: Slot) => void;
}): JSX.Element {
  let surface: HTMLDivElement | undefined;
  const cells = createMemo(() => monthGrid(props.cursor, { weekStart: props.weekStart }));
  const keys = createMemo(() => cells().map((cell) => cell.key));
  const byDay = createMemo(() => eventsByDay(props.events, keys()));
  const gesture = createCalendarGesture({
    surface: () => surface,
    slotAt: (point) => monthSlotAt(point, keys(), surface?.scrollTop ?? 0),
    // A month has no hour line, so only a SPAN can be resized — and by whole days.
    resizable: (event) => event.end > event.start,
    openMinutes: 0,
    snapMinutes: 1,
    minMinutes: 1,
    commit: (event, plan) => props.onGesture(event, plan),
  });
  const itemsOf = (key: DayKey) => byDay().get(key) ?? [];
  // The items a cell could not draw, named on the count's own hover: the count says how many
  // are hidden, never WHICH — and a narrow cell is exactly where a reader needs the names.
  const hiddenTitles = (key: DayKey): string =>
    itemsOf(key).slice(CHIPS_PER_DAY).map((event) => event.title).join(" · ");
  const flagsOf = (key: DayKey) => deadlineFlags(props.events, key);
  const urgencyOf = (event: CalendarEvent): DeadlineUrgency =>
    event.deadline === null ? "far" : deadlineUrgency(event.deadline, props.today, props.tint);
  // The cells the gesture would cover: every day from its planned start to its planned end.
  const ghostCovers = (key: DayKey) => {
    const active = gesture.state();
    if (!active) return false;
    const { plan } = active;
    const first = plan.day <= plan.endDay ? plan.day : plan.endDay;
    const last = plan.day <= plan.endDay ? plan.endDay : plan.day;
    return key >= first && key <= last;
  };
  const openItem = (event: CalendarEvent, e: MouseEvent) => {
    // A press that moved was a drag, not a click: it must not also open the block (§6.4).
    if (gesture.consumeDraggedClick()) return;
    props.onOpenEvent(event, e);
  };

  return (
    <div class="calendar-grid" role="grid" data-calendar-grid ref={surface}>
      <For each={weekdayHeads(props.locale, props.weekStart)}>
        {(head) => <div class="calendar-weekday" role="columnheader">{head}</div>}
      </For>
      <For each={cells()}>
        {(cell) => (
          <div
            class="calendar-day"
            classList={{
              "calendar-day-out": !cell.inMonth,
              "calendar-day-today": cell.today,
              "calendar-day-focus": props.focus !== undefined && cell.key === props.focus,
              "calendar-day-target": ghostCovers(cell.key),
            }}
            role="gridcell"
            data-calendar-day={cell.key}
            onClick={() => props.onEmptySlot({ day: cell.key, minutes: null })}
          >
            <div class="calendar-day-head">
              <button
                type="button"
                class="calendar-day-number"
                classList={{ "calendar-day-number-today": cell.today }}
                title={t("calendar-open-day")}
                onClick={(event) => {
                  event.stopPropagation();
                  props.onOpenDay(cell.key);
                }}
              >
                {dayNumber(cell)}
              </button>
              <For each={flagsOf(cell.key)}>
                {(event) => (
                  <button
                    type="button"
                    class={`calendar-deadline-flag calendar-deadline-${urgencyOf(event)}`}
                    data-calendar-deadline={event.id}
                    title={t("calendar-deadline-flag", { title: event.title })}
                    aria-label={t("calendar-deadline-flag", { title: event.title })}
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onOpenEvent(event, e);
                    }}
                  />
                )}
              </For>
            </div>
            <div class="calendar-day-items">
              <For each={itemsOf(cell.key).slice(0, CHIPS_PER_DAY)}>
                {(event) => (
                  <CalendarItem
                    event={event}
                    onOpen={openItem}
                    // A cell that shows the block only because it is DUE there carries the
                    // deadline: not grabbable, so a drag never rewrites the wrong date (§6.4).
                    onGrab={dueOnly(event, cell.key) ? undefined : (e) => gesture.grab(event, "move", e)}
                    onResize={event.end > event.start ? (edge, e) => gesture.grab(event, edge, e) : undefined}
                  />
                )}
              </For>
              <Show when={itemsOf(cell.key).length > CHIPS_PER_DAY}>
                <span class="calendar-day-more" title={hiddenTitles(cell.key)}>
                  {t("calendar-more-items", { count: itemsOf(cell.key).length - CHIPS_PER_DAY })}
                </span>
              </Show>
            </div>
          </div>
        )}
      </For>
      {/* The ONE preview for this surface: a chip clips its own children, so the card it triggers
          is drawn here, beside the chip (`./preview.ts`). */}
      <CalendarPreview locale={props.locale} />
    </div>
  );
}


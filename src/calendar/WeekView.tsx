import { For, Show, createMemo, type JSX } from "solid-js";
import { t } from "../i18n";
import { CalendarItem } from "./CalendarItem";
import { CalendarPreview } from "./CalendarPreview";
import { OPEN_ITEM_MINUTES, bandEvents, deadlineFlags, dueOnly, timedLanes, type CalendarEvent, type TimedLane } from "./collector";
import { deadlineUrgency, type DeadlineUrgency } from "./config";
import type { DragPlan, Slot } from "./drag";
import { weekSlotAt } from "./drag";
import { createCalendarGesture } from "./gesture";
import { CALENDAR_HOUR_PX, dayTitle, hourLabel, minutesOfDay, MIN_BAR_MINUTES, MINUTES_PER_DAY, type DayKey } from "./dates";

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

/** The week face (phase 3.6, live since 3.8): seven day columns, an all-day band above
 *  them, and an hour line per column. A timed item is a bar at its own minutes from
 *  midnight, its height the recorded duration (or a marked display default when none is
 *  recorded), and overlapping items share the column side by side. A ⚑ flag sits on a due
 *  day (§6.9), tinted by how near it is. Items can be DRAGGED and RESIZED: the plan the
 *  pointer shows is the plan that gets written (§6.4). */
export function WeekView(props: {
  days: readonly DayKey[];
  events: readonly CalendarEvent[];
  locale: string;
  /** Today, the reference the ⚑ tints count from. */
  today: DayKey;
  /** A day to mark as "you are here" — a journal page's own day when its Week face is shown
   *  (ADR 0091). Absent for the sidebar panel, which has no page to anchor to. */
  focus?: DayKey;
  /** How many days before a deadline the flag turns urgent, then due. */
  tint: { soonDays: number; nowDays: number };
  snapMinutes: number;
  minMinutes: number;
  /** Pixels per hour — ONE number shared with the drag maths, so a bar's height and a
   *  drop's time can never disagree about the grid. */
  hourPx: number;
  onOpenDay: (key: DayKey) => void;
  onOpenEvent: (event: CalendarEvent, e: MouseEvent) => void;
  /** Write a gesture's plan (§6.4). */
  onGesture: (event: CalendarEvent, plan: DragPlan) => void;
  /** A click on an empty slot: quick-create there (§6.4/§3.7). */
  onEmptySlot: (slot: Slot) => void;
}): JSX.Element {
  let surface: HTMLDivElement | undefined;
  const grid = () => ({ hourPx: props.hourPx, snapMinutes: props.snapMinutes });
  const gesture = createCalendarGesture({
    surface: () => surface,
    slotAt: (point) => weekSlotAt(point, props.days, grid(), surface?.scrollTop ?? 0),
    resizable: (event) => event.time !== null && event.start === event.end,
    openMinutes: OPEN_ITEM_MINUTES,
    snapMinutes: props.snapMinutes,
    minMinutes: props.minMinutes,
    commit: (event, plan) => props.onGesture(event, plan),
  });
  const band = createMemo(() => props.days.map((day) => ({ day, items: bandEvents(props.events, day) })));
  const columns = createMemo(() => props.days.map((day) => ({
    day,
    lanes: timedLanes(props.events, day),
    flags: deadlineFlags(props.events, day),
  })));
  // Minutes → a percentage of the day, so the view scales with its own height. A bar never
  // shrinks below MIN_BAR_MINUTES and never runs past midnight.
  const place = (lane: TimedLane) => {
    const from = Math.max(0, Math.min(lane.from, MINUTES_PER_DAY - MIN_BAR_MINUTES));
    const to = Math.max(from + MIN_BAR_MINUTES, Math.min(lane.to, MINUTES_PER_DAY));
    return {
      top: `${(from / MINUTES_PER_DAY) * 100}%`,
      height: `${((to - from) / MINUTES_PER_DAY) * 100}%`,
      left: `${(lane.lane / lane.lanes) * 100}%`,
      width: `${100 / lane.lanes}%`,
      open: lane.open,
    };
  };
  // The ghost is the PLAN, placed on the same grid: what the pointer shows is exactly what
  // a release writes, so no gesture can surprise the writer.
  const ghost = createMemo(() => {
    const active = gesture.state();
    if (!active) return null;
    const { plan } = active;
    if (plan.time === null) return { day: plan.day, bar: null };
    const from = minutesOfDay(plan.time) ?? 0;
    const to = Math.max(from + MIN_BAR_MINUTES, minutesOfDay(plan.endTime) ?? from + OPEN_ITEM_MINUTES);
    return {
      day: plan.day,
      bar: {
        top: `${(from / MINUTES_PER_DAY) * 100}%`,
        height: `${((Math.min(to, MINUTES_PER_DAY) - from) / MINUTES_PER_DAY) * 100}%`,
      },
    };
  });
  // Overlaps are always allowed (§6.4); the ghost says how many it would clash with so the
  // user can decide — and a drop is never blocked.
  const clashes = createMemo(() => {
    const active = gesture.state();
    if (!active) return 0;
    const from = minutesOfDay(active.plan.time);
    if (from === null) return 0;
    const to = minutesOfDay(active.plan.endTime) ?? from + OPEN_ITEM_MINUTES;
    return timedLanes(props.events, active.plan.day)
      .filter((lane) => lane.event.id !== active.event.id && lane.from < to && lane.to > from).length;
  });
  const urgencyOf = (event: CalendarEvent): DeadlineUrgency =>
    event.deadline === null ? "far" : deadlineUrgency(event.deadline, props.today, props.tint);
  const openItem = (event: CalendarEvent, e: MouseEvent) => {
    // A press that moved was a drag, not a click: it must not also open the block (§6.4).
    if (gesture.consumeDraggedClick()) return;
    props.onOpenEvent(event, e);
  };


  const createAt = (e: MouseEvent) => {
    if (gesture.consumeDraggedClick()) return;
    if (!surface) return;
    const rect = surface.getBoundingClientRect();
    const point = { x: e.clientX - rect.left, y: e.clientY - rect.top, width: rect.width, height: rect.height };
    const slot = weekSlotAt(point, props.days, grid(), surface.scrollTop);
    if (slot) props.onEmptySlot(slot);
  };

  return (
    // `--calendar-cols` is the column count the head and the hour scroller share, derived
    // from the days actually drawn: a week with weekends off has five columns, not seven
    // with two blank ones, and the single-day face has one that fills the width.
    <div class="calendar-week" data-calendar-week style={{ "--calendar-hour": `${CALENDAR_HOUR_PX}px`, "--calendar-cols": `${Math.max(1, props.days.length)}` }}>
      <div class="calendar-week-head">
        <div class="calendar-week-gutter" />
        <For each={props.days}>
          {(day) => (
            <button
              type="button"
              class="calendar-week-day"
              classList={{ "calendar-week-day-focus": props.focus !== undefined && day === props.focus }}
              data-calendar-week-day={day}
              onClick={() => props.onOpenDay(day)}
            >
              {dayTitle(day, props.locale)}
            </button>
          )}
        </For>
      </div>
      <div class="calendar-band">
        <div class="calendar-band-label">{t("calendar-all-day")}</div>
        <For each={band()}>
          {(column) => (
            <div
              class="calendar-band-day"
              classList={{ "calendar-band-target": ghost()?.day === column.day && ghost()?.bar === null }}
              data-calendar-band-day={column.day}
              onClick={() => props.onEmptySlot({ day: column.day, minutes: null })}
            >
              <For each={column.items}>
                {(event) => (
                  <CalendarItem
                    event={event}
                    onOpen={openItem}
                    // A day the block is only DUE on carries the deadline, not the block's own
                    // plan: a move here would rewrite the wrong date, so the mark is not grabbable
                    // (§6.4 — the deadline is edited on the block).
                    onGrab={dueOnly(event, column.day) ? undefined : (e) => gesture.grab(event, "move", e)}
                    onResize={event.end > event.start ? (edge, e) => gesture.grab(event, edge, e) : undefined}
                  />
                )}
              </For>
            </div>
          )}
        </For>
      </div>
      <div class="calendar-hours" ref={surface}>
        <div class="calendar-hour-gutter">
          <For each={HOURS}>{(hour) => <div class="calendar-hour-label">{hourLabel(hour)}</div>}</For>
        </div>
        <For each={columns()}>
          {(column) => (
            <div
              class="calendar-hour-column"
              classList={{ "calendar-hour-column-focus": props.focus !== undefined && column.day === props.focus }}
              data-calendar-column={column.day}
              onClick={createAt}
            >
              <For each={HOURS}>{(hour) => <div class="calendar-hour-line" data-calendar-hour={hour} />}</For>
              <For each={column.lanes}>
                {(lane) => (
                  <CalendarItem
                    event={lane.event}
                    onOpen={openItem}
                    timed={place(lane)}
                    // A bar on the day the block is DUE is the deadline's projection, so it is
                    // neither grabbable nor resizable here (the deadline's own chip edits it).
                    // The same goes for a SEGMENT of a span — a stay's check-in or check-out day:
                    // it is not the record's own day, and a move would rewrite the record's start
                    // date rather than the end the bar stands for. A span is edited on its block
                    // or on its all-day chip, which still marks it on every day it spans.
                    onGrab={dueOnly(lane.event, column.day) || lane.edge !== null ? undefined : (e) => gesture.grab(lane.event, "move", e)}
                    onResize={dueOnly(lane.event, column.day) || lane.edge !== null ? undefined : (edge, e) => gesture.grab(lane.event, edge, e)}
                  />
                )}
              </For>
              <Show when={ghost()?.day === column.day && ghost()?.bar}>
                {(bar) => (
                  <div
                    class="calendar-ghost"
                    classList={{ "calendar-ghost-clash": clashes() > 0 }}
                    data-calendar-ghost
                    style={{ top: bar().top, height: bar().height }}
                  />
                )}
              </Show>
              <For each={column.flags}>
                {(event) => (
                  <button
                    type="button"
                    class={`calendar-deadline-flag calendar-deadline-${urgencyOf(event)}`}
                    data-calendar-deadline={event.id}
                    title={t("calendar-deadline-flag", { title: event.title })}
                    aria-label={t("calendar-deadline-flag", { title: event.title })}
                    onClick={(e) => props.onOpenEvent(event, e)}
                  />
                )}
              </For>
              <Show when={clashes() > 0 && ghost()?.day === column.day}>
                <span class="calendar-clash-hint">{t("calendar-conflicts", { count: clashes() })}</span>
              </Show>
            </div>
          )}
        </For>
      </div>
      {/* The ONE preview for this surface: a chip clips its own children, so the card it triggers
          is drawn here, beside the chip (`./preview.ts`). */}
      <CalendarPreview locale={props.locale} />
    </div>
  );
}

// The week face (phase 3.6 + §6.9): seven day columns with an all-day band and an hour
// line each, timed items placed by their own minutes, overlapping items side by side, a
// ⚑ flag on the day an item is DUE, and click-through through the sheet's own opener.
import { afterEach, beforeAll, expect, it } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { resetStore } from "../document";
import type { FormulaEvalRow } from "../sheet/formulaEval";
import { WeekView } from "./WeekView";
import type { DragPlan, Slot } from "./drag";
import type { CalendarEvent, CalendarSpanField } from "./collector";
import { CALENDAR_HOUR_PX, dayKeyOfIso, MINUTES_PER_DAY, weekDays, type DayKey } from "./dates";

beforeAll(() => initParser());
afterEach(() => {
  resetStore();
  document.body.innerHTML = "";
});

const day = (iso: string) => dayKeyOfIso(iso)!;
// 2026-12-14 is a Monday, so this is the week Dec 14 – 20.
const WEEK: DayKey[] = weekDays(day("2026-12-16"), 1);

function event(id: string, title: string, iso: string, extra: { tag?: string | null; color?: string | null; time?: string | null; endTime?: string | null; end?: string; deadline?: string; deadlineTime?: string | null; zone?: string | null; zoneLabel?: string | null; endZone?: string | null; endZoneLabel?: string | null; localTime?: string | null; localEndTime?: string | null; durationMinutes?: number | null } = {}): CalendarEvent {
  const start = day(iso);
  const end = extra.end ? day(extra.end) : start;
  return {
    id,
    title,
    source: "tasks",
    tag: extra.tag ?? null,
    color: extra.color ?? null,
    marker: null,
    start,
    end,
    time: extra.time ?? null,
    endTime: extra.endTime ?? null,
    allDay: (extra.time ?? null) === null,
    field: "at",
    endField: (extra.end ? "end" : null) as CalendarSpanField | null,
    deadline: extra.deadline ? day(extra.deadline) : null,
    deadlineTime: extra.deadlineTime ?? null,
    zone: extra.zone ?? null,
    zoneLabel: extra.zoneLabel ?? null,
    endZone: extra.endZone ?? null,
    endZoneLabel: extra.endZoneLabel ?? null,
    localTime: extra.localTime ?? null,
    localEndTime: extra.localEndTime ?? null,
    durationMinutes: extra.durationMinutes ?? null,
    row: { id, page: "Journal" } as FormulaEvalRow,
  };
}

function mount(
  events: CalendarEvent[],
  handlers: {
    day?: (key: DayKey) => void;
    item?: (event: CalendarEvent) => void;
    gesture?: (event: CalendarEvent, plan: DragPlan) => void;
    slot?: (slot: Slot) => void;
  } = {},
) {
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => (
    <WeekView
      days={WEEK}
      events={events}
      locale="en"
      today={day("2026-12-16")}
      tint={{ soonDays: 7, nowDays: 2 }}
      snapMinutes={15}
      minMinutes={15}
      hourPx={CALENDAR_HOUR_PX}
      onOpenDay={(key) => handlers.day?.(key)}
      onOpenEvent={(event) => handlers.item?.(event)}
      onGesture={(event, plan) => handlers.gesture?.(event, plan)}
      onEmptySlot={(slot) => handlers.slot?.(slot)}
    />
  ), root);
  return { root, dispose };
}

const column = (root: HTMLElement, iso: string) => root.querySelector(`[data-calendar-column="${day(iso)}"]`) as HTMLElement;
const bandDay = (root: HTMLElement, iso: string) => root.querySelector(`[data-calendar-band-day="${day(iso)}"]`) as HTMLElement;

it("draws seven day columns, an all-day band and 24 hour lines each", () => {
  const { root, dispose } = mount([]);
  expect(root.querySelectorAll("[data-calendar-week-day]")).toHaveLength(7);
  expect(root.querySelectorAll("[data-calendar-band-day]")).toHaveLength(7);
  expect(root.querySelectorAll("[data-calendar-column]")).toHaveLength(7);
  expect(root.querySelectorAll("[data-calendar-hour]")).toHaveLength(24 * 7);
  dispose();
});

it("places a timed item by its own minutes, its height the recorded duration", () => {
  const { root, dispose } = mount([event("s", "Standup", "2026-12-14", { time: "09:30", endTime: "09:45" })]);
  const bar = column(root, "2026-12-14").querySelector("[data-calendar-item='s']") as HTMLElement;
  expect(parseFloat(bar.style.top)).toBeCloseTo((570 / MINUTES_PER_DAY) * 100, 2);
  expect(parseFloat(bar.style.height)).toBeCloseTo((15 / MINUTES_PER_DAY) * 100, 2);
  expect(bar.style.left).toBe("0%");
  expect(bar.style.width).toBe("100%");
  // A one-day item belongs to one column only.
  expect(column(root, "2026-12-15").querySelector("[data-calendar-item]")).toBeNull();
  dispose();
});

it("marks an item whose record names no end, rather than implying a duration", () => {
  const { root, dispose } = mount([event("f", "Focus", "2026-12-14", { time: "10:00" })]);
  const bar = column(root, "2026-12-14").querySelector("[data-calendar-item='f']") as HTMLElement;
  expect(bar.classList.contains("calendar-item-open")).toBe(true);
  expect(parseFloat(bar.style.height)).toBeCloseTo((30 / MINUTES_PER_DAY) * 100, 2);
  dispose();
});

it("shares an overlapping hour side by side", () => {
  const { root, dispose } = mount([
    event("a", "A", "2026-12-14", { time: "09:00", endTime: "11:00" }),
    event("b", "B", "2026-12-14", { time: "10:00", endTime: "10:30" }),
  ]);
  const first = column(root, "2026-12-14").querySelector("[data-calendar-item='a']") as HTMLElement;
  const second = column(root, "2026-12-14").querySelector("[data-calendar-item='b']") as HTMLElement;
  expect(first.style.width).toBe("50%");
  expect(first.style.left).toBe("0%");
  expect(second.style.width).toBe("50%");
  expect(second.style.left).toBe("50%");
  dispose();
});

it("bands an all-day item and a span, and keeps them off the hour lines", () => {
  const { root, dispose } = mount([
    event("d", "Birthday", "2026-12-16"),
    event("trip", "Berlin", "2026-12-15", { end: "2026-12-17" }),
    event("m", "Standup", "2026-12-16", { time: "09:30", endTime: "09:45" }),
  ]);
  expect(bandDay(root, "2026-12-16").textContent).toContain("Birthday");
  for (const iso of ["2026-12-15", "2026-12-16", "2026-12-17"]) {
    expect(bandDay(root, iso).textContent).toContain("Berlin");
  }
  expect(bandDay(root, "2026-12-18").textContent).not.toContain("Berlin");
  // A single-day timed item is on the hour line, never in the band.
  expect(bandDay(root, "2026-12-16").textContent).not.toContain("Standup");
  expect(column(root, "2026-12-16").querySelector("[data-calendar-item='m']")).not.toBeNull();
  dispose();
});
it("lays a record out as a CARD — clock line, wrapping heading line, tag line", () => {
  const { root, dispose } = mount([
    event("stay", "Ginger Mysuru", "2026-12-15", { time: "14:00", end: "2026-12-17", endTime: "11:00", tag: "booking" }),
  ]);
  const chip = column(root, "2026-12-15").querySelector("[data-calendar-item='stay']") as HTMLElement;
  // The item is the preview's own shape: its own line per fact, so nothing has to be clamped away.
  const lines = [...chip.children].map((el) => el.className);
  expect(lines).toEqual(["calendar-item-time", "calendar-item-title", "calendar-item-tag"]);
  expect(chip.querySelector(".calendar-item-time")!.textContent).toBe("14:00 → 11:00");
  expect(chip.querySelector(".calendar-item-title")!.textContent).toBe("Ginger Mysuru");
  dispose();
});

it("shows a record's own details on hover — heading, FROM and TO, days, tag — and hides them again", () => {
  const { root, dispose } = mount([
    event("stay", "Ginger Mysuru", "2026-12-15", { time: "14:00", end: "2026-12-17", endTime: "11:00", tag: "booking" }),
  ]);
  const chip = column(root, "2026-12-15").querySelector("[data-calendar-item='stay']") as HTMLElement;
  // The card leads with the clock, and the hover adds what a cell cannot hold.
  expect(chip.firstElementChild!.classList.contains("calendar-item-time")).toBe(true);
  expect(root.querySelector("[data-calendar-preview]")).toBeNull();
  chip.dispatchEvent(new Event("pointerenter", { bubbles: false, cancelable: true }));
  const card = root.querySelector("[data-calendar-preview]") as HTMLElement;
  expect(card).not.toBeNull();
  expect(card.textContent).toContain("Ginger Mysuru");
  expect(card.textContent).toContain("14:00 → 11:00");
  expect(card.textContent).toContain("#booking");
  // The page the record lives on, and the days a span covers: a preview may say what a chip cannot.
  expect(card.textContent).toContain("Journal");
  expect(card.textContent).toContain("Dec");
  expect(card.hasAttribute("data-calendar-preview")).toBe(true);
  chip.dispatchEvent(new Event("pointerleave", { bubbles: false, cancelable: true }));
  expect(root.querySelector("[data-calendar-preview]")).toBeNull();
  dispose();
});

it("prints a timed record's own clock — a bar's position never names an hour", () => {
  const { root, dispose } = mount([
    event("m", "Standup", "2026-12-16", { time: "09:30", endTime: "09:45", end: "2026-12-16" }),
    event("stay", "Ginger Mysuru", "2026-12-15", { time: "14:00", end: "2026-12-17", endTime: "11:00" }),
    event("d", "Birthday", "2026-12-16"),
  ]);
  expect(column(root, "2026-12-16").querySelector("[data-calendar-item='m']")!.textContent).toContain("09:30 → 09:45");
  // A stay's own ends are ON the hour grid — check-in from 14:00, check-out to 11:00 — and each
  // bar names the stay's clock. The day it merely covers keeps the all-day band's run of days.
  expect(column(root, "2026-12-15").querySelector("[data-calendar-item='stay']")!.textContent).toContain("14:00 → 11:00");
  expect(column(root, "2026-12-17").querySelector("[data-calendar-item='stay']")!.textContent).toContain("14:00 → 11:00");
  expect(column(root, "2026-12-16").querySelector("[data-calendar-item='stay']")).toBeNull();
  expect(bandDay(root, "2026-12-16").querySelector("[data-calendar-item='stay']")!.textContent).toContain("14:00 → 11:00");
  // A segment is not the record's own day, so its drag is withheld — a move there would rewrite
  // the record's start date instead of the end the bar stands for. The band chip still drags.
  expect(column(root, "2026-12-15").querySelector("[data-calendar-item='stay']")!.classList.contains("calendar-item-grabbable")).toBe(false);
  expect(column(root, "2026-12-17").querySelector("[data-calendar-item='stay']")!.classList.contains("calendar-item-grabbable")).toBe(false);
  expect(bandDay(root, "2026-12-16").querySelector("[data-calendar-item='stay']")!.classList.contains("calendar-item-grabbable")).toBe(true);
  // An all-day record names no clock, so none is invented for it.
  expect(bandDay(root, "2026-12-16").querySelector("[data-calendar-item='d']")!.textContent).not.toMatch(/\d\d:\d\d/);
  dispose();
});



it("flags a deadline on its due day, which need not be the item's own day", () => {
  const { root, dispose } = mount([event("t", "File taxes", "2026-12-14", { time: "09:30", deadline: "2026-12-18" })]);
  expect(column(root, "2026-12-14").querySelector("[data-calendar-deadline]")).toBeNull();
  const flag = column(root, "2026-12-18").querySelector("[data-calendar-deadline='t']") as HTMLElement;
  expect(flag.getAttribute("title")).toContain("File taxes");

  dispose();
});

// A drag or resize on the live calendar (§6.4): a press that MOVES plans a write and shows
// a ghost; a press that does not moves nothing and stays a click. Geometry is the view's
// own, so the tests stub the surface's rect the way a laid-out panel would report it.
const rectOf = (element: Element, box: { left?: number; top?: number; width: number; height: number }) => {
  element.getBoundingClientRect = () => ({
    left: box.left ?? 0, top: box.top ?? 0, width: box.width, height: box.height,
    right: (box.left ?? 0) + box.width, bottom: (box.top ?? 0) + box.height, x: box.left ?? 0, y: box.top ?? 0,
    toJSON: () => ({}),
  }) as DOMRect;
};
const pointer = (type: string, x: number, y: number) =>
  new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, pointerId: 1 });

it("plans a move while the pointer travels, and commits one plan on release", () => {
  const plans: DragPlan[] = [];
  const { root, dispose } = mount([event("s", "Standup", "2026-12-14", { time: "09:30", endTime: "09:45" })], {
    gesture: (_event, plan) => plans.push(plan),
  });
  // The surface is the hour scroller: its own box, with the 38px hour gutter in front of
  // seven equal day columns. 40px per hour, so the drag artefacts must land on a snapped
  // minute.
  const panel = root.querySelector("[data-calendar-week]") as HTMLElement;
  rectOf(panel, { width: 800, height: 800 });
  const surface = root.querySelector(".calendar-hours") as HTMLElement;
  rectOf(surface, { width: 800, height: 816 });
  const bar = column(root, "2026-12-14").querySelector("[data-calendar-item='s']") as HTMLElement;
  bar.dispatchEvent(pointer("pointerdown", 40, 390));
  // Nothing has been written yet: a press is not a drop.
  expect(plans).toEqual([]);
  // 2 columns to the right (Dec 16) and 1 hour down (10:30).
  window.dispatchEvent(pointer("pointermove", 40 + (800 - 38) / 7 * 2, 390 + CALENDAR_HOUR_PX));
  expect(root.querySelector("[data-calendar-ghost]")).not.toBeNull();
  window.dispatchEvent(pointer("pointerup", 40 + (800 - 38) / 7 * 2, 390 + CALENDAR_HOUR_PX));
  expect(plans).toHaveLength(1);
  expect(plans[0]).toEqual({ day: day("2026-12-16"), time: "10:30", endDay: day("2026-12-16"), endTime: "10:45" });
  dispose();
});

it("leaves a click a click: no gesture, no write, the block still opens", () => {
  const plans: DragPlan[] = [];
  const items: string[] = [];
  const { root, dispose } = mount([event("s", "Standup", "2026-12-14", { time: "09:30", endTime: "09:45" })], {
    gesture: (_event, plan) => plans.push(plan),
    item: (event) => items.push(event.id),
  });
  const surface = root.querySelector(".calendar-hours") as HTMLElement;
  rectOf(surface, { width: 800, height: 816 });
  const bar = column(root, "2026-12-14").querySelector("[data-calendar-item='s']") as HTMLElement;
  bar.dispatchEvent(pointer("pointerdown", 40, 390));
  window.dispatchEvent(pointer("pointerup", 40, 390));
  bar.click();
  expect(plans).toEqual([]);
  expect(items).toEqual(["s"]);
  dispose();
});

it("resizes from the bottom edge, and cancels on Escape", () => {
  const plans: DragPlan[] = [];
  const { root, dispose } = mount([event("s", "Standup", "2026-12-14", { time: "09:30", endTime: "09:45" })], {
    gesture: (_event, plan) => plans.push(plan),
  });
  const surface = root.querySelector(".calendar-hours") as HTMLElement;
  rectOf(surface, { width: 800, height: 816 });
  const handle = column(root, "2026-12-14").querySelector("[data-calendar-resize='end']") as HTMLElement;
  handle.dispatchEvent(pointer("pointerdown", 40, 630));
  window.dispatchEvent(pointer("pointermove", 40, 630 + CALENDAR_HOUR_PX));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(root.querySelector("[data-calendar-ghost]")).toBeNull();
  window.dispatchEvent(pointer("pointerup", 40, 630 + CALENDAR_HOUR_PX));
  expect(plans).toEqual([]);
  dispose();
});

it("tints a deadline flag by how near it is (§6.9)", () => {
  // Today is 2026-12-16 inside the drawn week (Dec 14–20), so one flag per tint lands in
  // the grid: 3 days out is urgent, that day is due, yesterday is overdue.
  const { root, dispose } = mount([
    event("soon", "Soon", "2026-12-14", { deadline: "2026-12-19" }),
    event("now", "Now", "2026-12-14", { deadline: "2026-12-16" }),
    event("late", "Late", "2026-12-14", { deadline: "2026-12-15" }),
  ]);
  const classes = (id: string) => (root.querySelector(`[data-calendar-deadline='${id}']`) as HTMLElement).className;
  expect(classes("soon")).toContain("calendar-deadline-soon");
  expect(classes("now")).toContain("calendar-deadline-now");
  expect(classes("late")).toContain("calendar-deadline-overdue");
  dispose();
});

it("offers a slot when an empty hour line is clicked (§3.7)", () => {
  const slots: Slot[] = [];
  const { root, dispose } = mount([], { slot: (slot) => slots.push(slot) });
  const surface = root.querySelector(".calendar-hours") as HTMLElement;
  rectOf(surface, { width: 800, height: 816 });
  const columnEl = column(root, "2026-12-15");
  columnEl.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 40 + (800 - 38) / 7, clientY: 68 }));
  expect(slots).toHaveLength(1);
  expect(slots[0]).toEqual({ day: day("2026-12-15"), minutes: 120 });
  dispose();
});

it("opens the day's page from its head, and the block from its bar or its flag", () => {
  const days: DayKey[] = [];
  const items: string[] = [];
  const { root, dispose } = mount([event("t", "File taxes", "2026-12-14", { time: "09:30", deadline: "2026-12-15" })], {
    day: (key) => days.push(key),
    item: (event) => items.push(event.id),
  });
  (root.querySelector("[data-calendar-week-day='20261214']") as HTMLElement).click();
  (column(root, "2026-12-14").querySelector("[data-calendar-item='t']") as HTMLElement).click();
  (column(root, "2026-12-15").querySelector("[data-calendar-deadline='t']") as HTMLElement).click();
  expect(days).toEqual([day("2026-12-14")]);
  expect(items).toEqual(["t", "t"]);
  dispose();
});


it("draws the item on its DUE day too, at the deadline's own time (ADR 0091)", () => {
  const { root, dispose } = mount([event("t", "File taxes", "2026-12-14", { time: "09:30", deadline: "2026-12-18", deadlineTime: "14:30" })]);
  // Its own day keeps the plan's bar, grabbable as always...
  const own = column(root, "2026-12-14").querySelector("[data-calendar-item='t']") as HTMLElement;
  expect(own).not.toBeNull();
  expect(own.classList.contains("calendar-item-grabbable")).toBe(true);
  // ...and the due day shows the SAME block as a projection: a bar at the deadline's time.
  const due = column(root, "2026-12-18").querySelector("[data-calendar-item='t']") as HTMLElement;
  expect(due).not.toBeNull();
  // A due mark carries the deadline, not the block's own plan, so it is never grabbable (§6.4).
  expect(due.classList.contains("calendar-item-grabbable")).toBe(false);
  // The ⚑ is still its own answer on that day.
  expect(column(root, "2026-12-18").querySelector("[data-calendar-deadline='t']")).not.toBeNull();
  dispose();
});

it("puts a due day with no clock time in the Notes band, ungrabable", () => {
  const { root, dispose } = mount([event("t", "File taxes", "2026-12-14", { deadline: "2026-12-18" })]);
  const chip = bandDay(root, "2026-12-18").querySelector("[data-calendar-item='t']") as HTMLElement;
  expect(chip).not.toBeNull();
  expect(chip.classList.contains("calendar-item-grabbable")).toBe(false);
  // The due day's mark is in the band, never on its hour line.
  expect(column(root, "2026-12-18").querySelector("[data-calendar-item='t']")).toBeNull();
  dispose();
});

it("prints a zoned record's own clocks and its real length, not the app's reading of them (§6.9)", () => {
  const { root, dispose } = mount([
    event("f", "BER → JFK", "2026-12-14", {
      time: "09:30",
      endTime: "18:45",
      end: "2026-12-14",
      zone: "Europe/Berlin",
      zoneLabel: "CET",
      endZone: "America/New_York",
      endZoneLabel: "EST",
      localEndTime: "12:45",
      durationMinutes: 555,
    }),
  ]);
  const bar = column(root, "2026-12-14").querySelector("[data-calendar-item='f']") as HTMLElement;
  const zone = bar.querySelector(".calendar-item-zone") as HTMLElement;
  expect(zone.textContent).toBe("09:30 CET → 12:45 EST · 9h15m");
  expect(zone.getAttribute("data-calendar-zone")).toBe("Europe/Berlin");
  expect(zone.getAttribute("data-calendar-duration")).toBe("555");
  // The hour the app's own frame placed the bar at is on the tooltip, so the two never blur.
  expect(zone.getAttribute("title")).toBe("BER → JFK (09:30–18:45)");
  dispose();
});

it("says nothing extra on an unzoned record: its time is the app's own clock", () => {
  const { root, dispose } = mount([event("p", "Standup", "2026-12-14", { time: "09:30", endTime: "09:45" })]);
  const bar = column(root, "2026-12-14").querySelector("[data-calendar-item='p']") as HTMLElement;
  expect(bar.querySelector(".calendar-item-zone")).toBeNull();
  dispose();
});


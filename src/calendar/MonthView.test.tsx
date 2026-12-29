// The month face (phase 3.2–3.5): six week rows, each item in its own day's cell, a
// multi-day item marked as a span, a capped chip list with a count, and a click that
// reaches the block through the sheet's own opener.
import { afterEach, beforeAll, expect, it } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { resetStore } from "../document";
import { setDoc } from "../document/model";
import { BLOCK_COLOR_SWATCH } from "../blockColors";
import type { FormulaEvalRow } from "../sheet/formulaEval";
import { MonthView } from "./MonthView";
import type { DragPlan, Slot } from "./drag";
import type { CalendarEvent, CalendarSpanField } from "./collector";
import { CHIPS_PER_DAY, dayKeyOfIso } from "./dates";

beforeAll(() => initParser());
afterEach(() => {
  resetStore();
  document.body.innerHTML = "";
});

const day = (iso: string) => dayKeyOfIso(iso)!;
const DEC = { year: 2026, month: 11 };

function event(id: string, title: string, iso: string, extra: { tag?: string | null; color?: string | null; end?: string; deadline?: string; deadlineTime?: string | null; time?: string | null } = {}): CalendarEvent {
  return {
    id,
    title,
    source: "tasks",
    tag: extra.tag ?? null,
    color: extra.color ?? null,
    marker: null,
    start: day(iso),
    end: day(extra.end ?? iso),
    time: extra.time ?? null,
    endTime: null,
    allDay: extra.time == null,
    field: "at",
    endField: (extra.end ? "end" : null) as CalendarSpanField | null,
    deadline: extra.deadline ? day(extra.deadline) : null,
    deadlineTime: extra.deadlineTime ?? null,
    zone: null,
    zoneLabel: null,
    endZone: null,
    endZoneLabel: null,
    localTime: null,
    localEndTime: null,
    durationMinutes: null,
    row: { id, page: "Journal" } as FormulaEvalRow,
  };
}

function mount(
  events: CalendarEvent[],
  handlers: {
    day?: (key: number) => void;
    item?: (event: CalendarEvent) => void;
    gesture?: (event: CalendarEvent, plan: DragPlan) => void;
    slot?: (slot: Slot) => void;
  } = {},
) {
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => (
    <MonthView
      cursor={DEC}
      events={events}
      locale="en"
      weekStart={1}
      today={day("2026-12-16")}
      tint={{ soonDays: 7, nowDays: 2 }}
      onOpenDay={(key) => handlers.day?.(key)}
      onOpenEvent={(event) => handlers.item?.(event)}
      onGesture={(event, plan) => handlers.gesture?.(event, plan)}
      onEmptySlot={(slot) => handlers.slot?.(slot)}
    />
  ), root);
  return { root, dispose };
}

const cellOf = (root: HTMLElement, iso: string) => root.querySelector(`[data-calendar-day="${day(iso)}"]`) as HTMLElement;

it("draws six week rows, with the borrowed days receding", () => {
  const { root, dispose } = mount([]);
  expect(root.querySelectorAll("[data-calendar-day]")).toHaveLength(42);
  expect(root.querySelectorAll(".calendar-weekday")).toHaveLength(7);
  // December 2026 has 31 days, so 42 - 31 cells come from its neighbours.
  expect(root.querySelectorAll(".calendar-day-out")).toHaveLength(42 - 31);
  dispose();
});

it("puts an item in its own day's cell", () => {
  const { root, dispose } = mount([event("w1", "Deadlift day", "2026-12-14")]);
  expect(cellOf(root, "2026-12-14").textContent).toContain("Deadlift day");
  expect(cellOf(root, "2026-12-13").textContent).not.toContain("Deadlift day");
  dispose();
});

it("draws a multi-day item on every day it spans, marked as a span", () => {
  const { root, dispose } = mount([event("t1", "Trip", "2026-12-14", { end: "2026-12-16" })]);
  for (const iso of ["2026-12-14", "2026-12-15", "2026-12-16"]) {
    expect(cellOf(root, iso).textContent).toContain("Trip");
  }
  expect(cellOf(root, "2026-12-17").textContent).not.toContain("Trip");
  const chip = cellOf(root, "2026-12-15").querySelector(".calendar-item") as HTMLElement;
  expect(chip.classList.contains("calendar-item-span")).toBe(true);
  dispose();
});

it("caps a day's chips and counts the rest, so a busy day cannot push the grid apart", () => {
  const many = [1, 2, 3, 4, 5].map((n) => event(`e${n}`, `Item ${n}`, "2026-12-14"));
  const { root, dispose } = mount(many);
  const cell = cellOf(root, "2026-12-14");
  expect(cell.querySelectorAll(".calendar-item")).toHaveLength(CHIPS_PER_DAY);
  expect(cell.querySelector(".calendar-day-more")?.textContent).toContain(String(many.length - CHIPS_PER_DAY));
  dispose();
});

it("opens a day's journal page from its number, and the block from its chip", () => {
  const days: number[] = [];
  const items: string[] = [];
  const { root, dispose } = mount([event("w1", "Deadlift day", "2026-12-14")], {
    day: (key) => days.push(key),
    item: (event) => items.push(event.id),
  });
  (cellOf(root, "2026-12-14").querySelector(".calendar-day-number") as HTMLElement).click();
  (cellOf(root, "2026-12-14").querySelector("[data-calendar-item]") as HTMLElement).click();
  expect(days).toEqual([day("2026-12-14")]);
  expect(items).toEqual(["w1"]);
  dispose();
});

it("flags a deadline on its due day, not only on the item's own day (§6.9)", () => {
  const items: string[] = [];
  const { root, dispose } = mount([event("t", "File taxes", "2026-12-14", { deadline: "2026-12-18" })], {
    item: (event) => items.push(event.id),
  });
  expect(cellOf(root, "2026-12-14").querySelector("[data-calendar-deadline]")).toBeNull();
  const flag = cellOf(root, "2026-12-18").querySelector("[data-calendar-deadline='t']") as HTMLElement;
  expect(flag.getAttribute("title")).toContain("File taxes");
  flag.click();
  expect(items).toEqual(["t"]);
  dispose();
});

it("colours a chip from its tag page, the same source the inline tag reads (ADR 0087)", () => {
  setDoc({
    byId: { wcolor: { id: "wcolor", raw: "color:: red", page: "Workout", parent: null, children: [], collapsed: false } },
    pages: [{ name: "Workout", kind: "page", title: "Workout", preBlock: null, roots: ["wcolor"], format: "md", readOnly: false, guide: false }],
    feed: ["Workout"],
    loaded: true,
  });
  const { root, dispose } = mount([event("w1", "Hello #Workout", "2026-12-14", { tag: "Workout" })]);
  const chip = cellOf(root, "2026-12-14").querySelector("[data-calendar-item]") as HTMLElement;
  expect(chip.getAttribute("style") ?? "").toContain("--tine-tag-color");
  // The tag is drawn as its BADGE, in the tag's own colour — never as the raw `#test` the block
  // spells in its text, which is taken out of the chip's words.
  expect(chip.querySelector(".calendar-item-title")?.textContent).toBe("Hello");
  const badge = chip.querySelector("[data-calendar-tag]") as HTMLElement;
  expect(badge.textContent).toBe("#Workout");
  expect(badge.style.getPropertyValue("--tine-tag-color")).toBe(BLOCK_COLOR_SWATCH.red);
  dispose();
});

it("lets a block's own background-colour outrank its tag on the chip (the colour you pick)", () => {
  const { root, dispose } = mount([event("c1", "Gym", "2026-12-14", { tag: "Workout", color: "#a6e3b4" })]);
  const chip = cellOf(root, "2026-12-14").querySelector("[data-calendar-item]") as HTMLElement;
  expect(chip.getAttribute("style") ?? "").toContain("--tine-tag-color: #a6e3b4");
  // …and the TAG's badge keeps the tag's own colour rather than the block's: the colour you pick
  // for a block never repaints the tag that put it on the calendar.
  expect((chip.querySelector("[data-calendar-tag]") as HTMLElement).style.getPropertyValue("--tine-tag-color")).toBe("");
  dispose();
});


// The month face is live too (§6.4): a chip drags across cells, a span's edge resizes by
// days, and an empty cell click offers quick-create. Geometry is stubbed the way a laid-out
// six-week grid reports itself.
const rectOf = (element: Element, box: { width: number; height: number }) => {
  element.getBoundingClientRect = () => ({
    left: 0, top: 0, width: box.width, height: box.height,
    right: box.width, bottom: box.height, x: 0, y: 0, toJSON: () => ({}),
  }) as DOMRect;
};
const pointer = (type: string, x: number, y: number) =>
  new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, pointerId: 1 });

// The grid is 700px square: seven 100px columns, then a 100px head row and six week rows.
const cellPoint = (row: number, column: number) => ({ x: column * 100 + 50, y: (row + 1) * 100 + 50 });

it("moves a chip to another day, and marks the cells the drop would cover", () => {
  const plans: DragPlan[] = [];
  const { root, dispose } = mount([event("s", "Standup", "2026-12-14")], { gesture: (_e, plan) => plans.push(plan) });
  const grid = root.querySelector("[data-calendar-grid]") as HTMLElement;
  rectOf(grid, { width: 700, height: 700 });
  // The DOM holds the cells in the grid's own reading order, so the test targets a cell by
  // its row and column rather than by a date it would have to recompute.
  const cellAt = (row: number, column: number) => Number((root.querySelectorAll("[data-calendar-day]")[row * 7 + column] as HTMLElement).dataset.calendarDay);
  const target = cellAt(2, 3);
  const chip = cellOf(root, "2026-12-14").querySelector("[data-calendar-item='s']") as HTMLElement;
  chip.dispatchEvent(pointer("pointerdown", 50, 150));
  window.dispatchEvent(pointer("pointermove", cellPoint(2, 3).x, cellPoint(2, 3).y));
  expect(root.querySelector(`[data-calendar-day="${target}"]`)?.classList.contains("calendar-day-target")).toBe(true);
  window.dispatchEvent(pointer("pointerup", cellPoint(2, 3).x, cellPoint(2, 3).y));
  expect(plans).toEqual([{ day: target, time: null, endDay: target, endTime: null }]);
  dispose();
});

it("resizes a span's end by whole days", () => {
  const plans: DragPlan[] = [];
  const { root, dispose } = mount([event("trip", "Berlin", "2026-12-15", { end: "2026-12-17" })], { gesture: (_e, plan) => plans.push(plan) });
  const grid = root.querySelector("[data-calendar-grid]") as HTMLElement;
  rectOf(grid, { width: 700, height: 700 });
  const cellAt = (row: number, column: number) => Number((root.querySelectorAll("[data-calendar-day]")[row * 7 + column] as HTMLElement).dataset.calendarDay);
  const handle = cellOf(root, "2026-12-15").querySelector("[data-calendar-resize='end']") as HTMLElement;
  handle.dispatchEvent(pointer("pointerdown", 50, 250));
  window.dispatchEvent(pointer("pointermove", cellPoint(2, 5).x, cellPoint(2, 5).y));
  window.dispatchEvent(pointer("pointerup", cellPoint(2, 5).x, cellPoint(2, 5).y));
  expect(plans).toHaveLength(1);
  expect(plans[0]).toEqual({ day: day("2026-12-15"), time: null, endDay: cellAt(2, 5), endTime: null });
  dispose();
});

it("offers quick-create when an empty cell is clicked (§3.7)", () => {
  const slots: Slot[] = [];
  const { root, dispose } = mount([], { slot: (slot) => slots.push(slot) });
  (cellOf(root, "2026-12-19") as HTMLElement).click();
  expect(slots).toEqual([{ day: day("2026-12-19"), minutes: null }]);
  dispose();
});

it("names a chip's whole record on hover, and a capped cell's hidden items on its count", () => {
  const { root, dispose } = mount([
    event("b", "BLR → IXE", "2026-12-16", { time: "06:15", tag: "booking" }),
    event("a", "Trip start", "2026-12-15", { tag: "trip" }),
    event("c", "Check in", "2026-12-15", { time: "14:00", tag: "booking" }),
    event("d", "Mysore Palace", "2026-12-15", { time: "10:00", tag: "booking" }),
    event("e", "Dinner", "2026-12-15", { time: "19:30", tag: "booking" }),
  ]);
  // The chip's own words and clock, with the tag named once (it is drawn as its badge).
  const chip = root.querySelector("[data-calendar-item='b']") as HTMLElement;
  expect(chip.textContent).toContain("06:15");
  expect(chip.getAttribute("title")).toBe("BLR → IXE · (06:15) · #booking");
  // A cell that could not draw everything names what it hid, on the count itself.
  const more = root.querySelector(".calendar-day-more") as HTMLElement;
  expect(more.textContent).toContain("1");
  expect(more.getAttribute("title")).toMatch(/Trip start|Check in|Mysore Palace|Dinner/);
  // The grid offers the same preview card: a month cell is the narrowest place a chip is read.
  chip.dispatchEvent(new Event("pointerenter", { bubbles: false, cancelable: true }));
  expect(root.querySelector("[data-calendar-preview]")!.textContent).toContain("BLR → IXE");
  chip.dispatchEvent(new Event("pointerleave", { bubbles: false, cancelable: true }));
  expect(root.querySelector("[data-calendar-preview]")).toBeNull();
  dispose();
});


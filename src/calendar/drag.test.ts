// Drag & resize (phase 3.8/3.8b, §6.4): the snap grid and the slot→plan arithmetic, then
// the WRITE — a gesture rewrites only the property the record already used, as one undo
// step, through the guarded document layer (a read-only page refuses and writes nothing).
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { initParser } from "../render/parse";
import { loadFeed, readSchedule, resetStore, undo, undoTopTag } from "../document";
import { doc } from "../document/model";
import type { BlockDto } from "../types";
import { facetsOf } from "../render/facets";
import type { FormulaEvalRow } from "../sheet/formulaEval";
import { OPEN_ITEM_MINUTES } from "./collector";
import { rawText } from "../i18n";
import { calendarEvents, type CalendarSource } from "./collector";
import { minutesUnder, monthSlotAt, planMove, planResize, snapMinutes, weekSlotAt, writeTimeEdit } from "./drag";
import { dayKeyOfIso, minutesToTimeText, weekDays, type DayKey } from "./dates";

const day = (iso: string): DayKey => dayKeyOfIso(iso)!;
const SOURCE: CalendarSource = { id: "tasks", label: rawText("Task"), query: "(task)" };

beforeAll(async () => { await initParser(); });
afterEach(() => resetStore());

let serial = 0;
const block = (raw: string): BlockDto => ({ id: `dg-${++serial}`, raw, collapsed: false, children: [] });

/** Load a page holding `raw` and answer the collector's own item for it, so the tests
 *  exercise the real field/end-field resolution rather than a hand-built event.
 *
 *  The row carries a DTO whose `properties` come from the app's OWN recognizer
 *  (`facetsOf` on the raw — exactly what the backend's parse hands the window), and is
 *  `detached` so the fixture reads that answer rather than the live node's seeded facets.
 *  The WRITE then lands on the live store block, which is what the assertions read back. */

// The geometry the panes hand the gesture: a week's gutter-and-columns, and a month's
// head row on top of six week rows. Pure, so the views can own every pixel without the
// drag maths living in JSX.
describe("turning a pointer into a slot (§6.4)", () => {
  const week = weekDays(day("2026-12-16"), 1);
  const grid = { hourPx: 34, snapMinutes: 15 };

  it("names the day column and the snapped minute under a week grid", () => {
    // 800px wide: a 38px gutter, then seven columns of ~108.9px. One hour is 34px.
    const point = (x: number, y: number) => ({ x, y, width: 800, height: 816 });
    expect(weekSlotAt(point(39, 0), week, grid)).toEqual({ day: week[0], minutes: 0 });
    expect(weekSlotAt(point(38 + 3 * ((800 - 38) / 7) + 5, 34), week, grid)).toEqual({ day: week[3], minutes: 60 });
    // In the gutter, or past the last column, there is no slot at all — a drop there writes
    // nothing rather than guessing a day.
    expect(weekSlotAt(point(10, 100), week, grid)).toBeNull();
    expect(weekSlotAt(point(810, 100), week, grid)).toBeNull();
  });

  it("names the month cell under a point, and refuses the weekday head row", () => {
    // 700px square: seven columns of 100px, then a head row and six week rows of 100px.
    const point = (x: number, y: number) => ({ x, y, width: 700, height: 700 });
    const cells = weekDays(day("2026-12-14"), 1).concat(weekDays(day("2026-12-21"), 1));
    expect(monthSlotAt(point(150, 120), cells)).toEqual({ day: cells[1], minutes: null });
    expect(monthSlotAt(point(150, 220), cells)).toEqual({ day: cells[8], minutes: null });
    expect(monthSlotAt(point(150, 40), cells)).toBeNull();
    expect(monthSlotAt(point(150, 690), cells)).toBeNull();
  });
});

function item(raw: string, opts: { readOnly?: boolean } = {}) {
  // Read the properties BEFORE loading the page: the loader seeds the facet cache for the
  // loaded raw from the page DTO, which in a fixture carries no properties.
  const facets = facetsOf(raw, "md");
  const dto = {
    ...block(raw),
    properties: facets.properties,
    tags: [] as string[],
    ...(facets.scheduled ? { scheduled: facets.scheduled } : {}),
    ...(facets.deadline ? { deadline: facets.deadline } : {}),
  };
  loadFeed([{ name: "P", title: "P", kind: "page", pre_block: null, format: "md", blocks: [dto], read_only: opts.readOnly === true } as never]);
  const row = { id: dto.id, page: "P", kind: "page", dto, detached: true } as FormulaEvalRow;
  const [event] = calendarEvents([row], SOURCE);
  return { id: dto.id, event, raw: () => doc.byId[dto.id].raw };
}

describe("the drag grid (§6.4)", () => {
  it("snaps minutes to the configured grid", () => {
    expect(snapMinutes(607, 15)).toBe(600);
    expect(snapMinutes(608, 15)).toBe(615);
    expect(snapMinutes(608, 30)).toBe(600);
    expect(snapMinutes(608, 5)).toBe(610);
  });

  it("prints a minute of the day as a time, never past midnight", () => {
    expect(minutesToTimeText(0)).toBe("00:00");
    expect(minutesToTimeText(570)).toBe("09:30");
    expect(minutesToTimeText(1440)).toBe("23:59");
    expect(minutesToTimeText(-30)).toBe("00:00");
  });

  it("turns a pixel offset into a snapped minute, and measures an item's length", () => {
    // One hour is 40px, a 15-minute grid: 44px below the grid's top is 60 → 60 minutes.
    expect(minutesUnder(44, 0, { hourPx: 40, snapMinutes: 15 })).toBe(60);
    expect(minutesUnder(-10, 0, { hourPx: 40, snapMinutes: 15 })).toBe(0);
    const { event } = item("Standup\nat:: 2026-12-14 09:30\nend:: 2026-12-14 09:45");
    expect(event.field).toBe("at");
    expect(event.endField).toBe("end");
  });
});


describe("planning a gesture (phase 3.8/3.8b, §6.4)", () => {
  it("moves a timed item to another day and time, keeping its length", () => {
    const { event } = item("Standup\nat:: 2026-12-14 09:30\nend:: 2026-12-14 09:45");
    const plan = planMove(event, { day: day("2026-12-16"), minutes: 630 }, { openMinutes: OPEN_ITEM_MINUTES, snapMinutes: 15 });
    expect(plan).toEqual({ day: day("2026-12-16"), time: "10:30", endDay: day("2026-12-16"), endTime: "10:45" });
  });

  it("shifts a multi-day span by the same number of days", () => {
    const { event } = item("Berlin\nstart:: 2026-12-10\nend:: 2026-12-13");
    expect(event.start).toBe(day("2026-12-10"));
    expect(event.end).toBe(day("2026-12-13"));
    const plan = planMove(event, { day: day("2026-12-12"), minutes: null }, { openMinutes: OPEN_ITEM_MINUTES, snapMinutes: 15 });
    expect(plan).toEqual({ day: day("2026-12-12"), time: null, endDay: day("2026-12-15"), endTime: null });
  });

  it("crosses the band: a chip dragged into the grid gains a time, a bar dragged into the band sheds it", () => {
    const allDay = item("Birthday\ndate:: 2026-12-14").event;
    const timed = planMove(allDay, { day: day("2026-12-14"), minutes: 555 }, { openMinutes: OPEN_ITEM_MINUTES, snapMinutes: 15 });
    expect(timed).toEqual({ day: day("2026-12-14"), time: "09:15", endDay: day("2026-12-14"), endTime: null });

    const bar = item("Standup\nat:: 2026-12-14 09:30\nend:: 2026-12-14 09:45").event;
    const band = planMove(bar, { day: day("2026-12-14"), minutes: null }, { openMinutes: OPEN_ITEM_MINUTES, snapMinutes: 15 });
    expect(band).toEqual({ day: day("2026-12-14"), time: null, endDay: day("2026-12-14"), endTime: null });
  });

  it("resizes the bottom edge, never below the configured minimum", () => {
    const { event } = item("Standup\nat:: 2026-12-14 09:30\nend:: 2026-12-14 10:00");
    const grown = planResize(event, { day: day("2026-12-14"), minutes: 660 }, "end", { minMinutes: 15, snapMinutes: 15, openMinutes: OPEN_ITEM_MINUTES });
    expect(grown).toEqual({ day: day("2026-12-14"), time: "09:30", endDay: day("2026-12-14"), endTime: "11:00" });
    // Dragged up past its own start: the floor is the minimum, not a negative bar.
    const floored = planResize(event, { day: day("2026-12-14"), minutes: 480 }, "end", { minMinutes: 15, snapMinutes: 15, openMinutes: OPEN_ITEM_MINUTES });
    expect(floored.endTime).toBe("09:45");
  });

  it("resizes the top edge, keeping the end where it was", () => {
    const { event } = item("Standup\nat:: 2026-12-14 09:30\nend:: 2026-12-14 10:00");
    const plan = planResize(event, { day: day("2026-12-14"), minutes: 540 }, "start", { minMinutes: 15, snapMinutes: 15, openMinutes: OPEN_ITEM_MINUTES });
    expect(plan).toEqual({ day: day("2026-12-14"), time: "09:00", endDay: day("2026-12-14"), endTime: "10:00" });
  });
});

describe("writing a gesture through the guarded layer (§6.4)", () => {
  it("rewrites the `at::` the record already used, and nothing else", () => {
    const { id, event, raw } = item("Standup\nat:: 2026-12-14 09:30\nend:: 2026-12-14 09:45\nnotes:: stand by\n");
    const plan = planMove(event, { day: day("2026-12-16"), minutes: 630 }, { openMinutes: OPEN_ITEM_MINUTES, snapMinutes: 15 });
    expect(writeTimeEdit(event, plan)).toBe(true);
    expect(raw()).toContain("at:: 2026-12-16 10:30");
    expect(raw()).toContain("end:: 2026-12-16 10:45");
    expect(raw()).toContain("notes:: stand by");
    expect(raw()).toContain("Standup");
    // One gesture is one undo step (§6.4): the tag is on the undo stack, and undoing it
    // puts the note back where it was.
    expect(undoTopTag()).toBe("calendar-gesture");
    undo();
    expect(doc.byId[id].raw).toContain("at:: 2026-12-14 09:30");
  });

  it("writes a SCHEDULED facet back inside its <…>, keeping the repeater", () => {
    const { id, event } = item("Ship it\nTODO\nSCHEDULED: <2026-12-14 Mon 09:30 +1w>");
    expect(event.field).toBe("scheduled");
    const plan = planMove(event, { day: day("2026-12-16"), minutes: 600 }, { openMinutes: OPEN_ITEM_MINUTES, snapMinutes: 15 });
    expect(writeTimeEdit(event, plan)).toBe(true);
    expect(readSchedule(id, "scheduled")).toMatchObject({ y: 2026, m: 11, d: 16, time: "10:00", repeater: "+1w" });
  });

  it("shifts a start::/end:: span by days", () => {
    const { event, raw } = item("Berlin\nstart:: 2026-12-10\nend:: 2026-12-13");
    const plan = planMove(event, { day: day("2026-12-12"), minutes: null }, { openMinutes: OPEN_ITEM_MINUTES, snapMinutes: 15 });
    expect(writeTimeEdit(event, plan)).toBe(true);
    expect(raw()).toContain("start:: 2026-12-12");
    expect(raw()).toContain("end:: 2026-12-15");
  });

  it("gives a date:: record a time in the same property, never a second one", () => {
    const { event, raw } = item("Birthday\ndate:: 2027-03-02");
    const plan = planMove(event, { day: day("2027-03-02"), minutes: 555 }, { openMinutes: OPEN_ITEM_MINUTES, snapMinutes: 15 });
    expect(writeTimeEdit(event, plan)).toBe(true);
    expect(raw()).toContain("date:: 2027-03-02 09:15");
    expect((raw().match(/date::/g) ?? []).length).toBe(1);
  });

  it("refuses on a read-only page, leaving the note exactly as it was", () => {
    const { id, event } = item("Standup\nat:: 2026-12-14 09:30", { readOnly: true });
    const before = doc.byId[id].raw;
    const plan = planMove(event, { day: day("2026-12-16"), minutes: 600 }, { openMinutes: OPEN_ITEM_MINUTES, snapMinutes: 15 });
    expect(writeTimeEdit(event, plan)).toBe(false);
    expect(doc.byId[id].raw).toBe(before);
  });
});

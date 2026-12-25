import { describe, expect, it } from "vitest";
import { rawText } from "../i18n";
import { bandEvents, calendarEvents, deadlineFlags, eventsByDay, mergeCalendarEvents, pageDayEvents, timedLanes, appearsOn, dueOnly, type CalendarSource } from "./collector";
import { dayKeyOfIso } from "./dates";
import type { FormulaEvalRow } from "../sheet/formulaEval";

const SOURCE: CalendarSource = { id: "tasks", label: rawText("Task"), query: "(task)" };

function row(id: string, raw: string, extra: { properties?: [string, string][]; tags?: string[]; scheduled?: string; deadline?: string; marker?: string } = {}): FormulaEvalRow {
  return {
    id,
    page: "Journal",
    kind: "journal",
    dto: {
      id,
      raw,
      collapsed: false,
      children: [],
      properties: extra.properties ?? [],
      tags: extra.tags ?? [],
      ...(extra.scheduled ? { scheduled: extra.scheduled } : {}),
      ...(extra.deadline ? { deadline: extra.deadline } : {}),
      ...(extra.marker ? { marker: extra.marker } : {}),
    },
  };
}

const day = (iso: string) => dayKeyOfIso(iso)!;

describe("calendar collector (phase 3.3–3.5)", () => {
  it("files a record by its `at::` — the timestamp that decides its journal home (ADR 0088)", () => {
    const events = calendarEvents([row("b1", "Morning run", { properties: [["at", "2026-12-14"]] })], SOURCE);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ id: "b1", title: "Morning run", start: day("2026-12-14"), end: day("2026-12-14"), source: "tasks" });
  });

  it("reads a planning facet through its day-name tail", () => {
    // OG writes `SCHEDULED: <2026-12-14 Mon>`; the tail must not defeat the date.
    const events = calendarEvents([row("b2", "Ping Ada", { scheduled: "2026-12-14 Mon" })], SOURCE);
    expect(events[0].start).toBe(day("2026-12-14"));
  });

  it("follows the plan's date order (§6.3): scheduled, deadline, at, start, date", () => {
    const everything = row("b3", "Everything", {
      properties: [["at", "2026-12-01"], ["start", "2026-11-30"], ["date", "2026-11-29"]],
      scheduled: "2026-12-02 Wed",
      deadline: "2026-12-03 Thu",
    });
    expect(calendarEvents([everything], SOURCE)[0].start).toBe(day("2026-12-02"));
    expect(calendarEvents([row("b4", "Deadline next", { properties: [["at", "2026-12-01"]], deadline: "2026-12-03 Thu" })], SOURCE)[0].start)
      .toBe(day("2026-12-03"));
    expect(calendarEvents([row("b5", "At only", { properties: [["at", "2026-12-01"]] })], SOURCE)[0].start).toBe(day("2026-12-01"));
    expect(calendarEvents([row("b6", "Span", { properties: [["start", "2026-11-30"], ["end", "2026-12-02"]] })], SOURCE)[0])
      .toMatchObject({ start: day("2026-11-30"), end: day("2026-12-02") });
    expect(calendarEvents([row("b7", "Plain date", { properties: [["date", "2027-03-02"]] })], SOURCE)[0])
      .toMatchObject({ start: day("2027-03-02"), allDay: true, time: null });
  });

  it("draws a multi-day item on every day it spans", () => {
    const events = calendarEvents([row("b5", "Trip", { properties: [["at", "2026-12-14"], ["end", "2026-12-16"]] })], SOURCE);
    expect(events[0]).toMatchObject({ start: day("2026-12-14"), end: day("2026-12-16") });
    const byDay = eventsByDay(mergeCalendarEvents(events), [day("2026-12-13"), day("2026-12-14"), day("2026-12-15"), day("2026-12-16"), day("2026-12-17")]);
    expect([...byDay].map(([key, list]) => [key, list.length])).toEqual([
      [day("2026-12-13"), 0], [day("2026-12-14"), 1], [day("2026-12-15"), 1], [day("2026-12-16"), 1], [day("2026-12-17"), 0],
    ]);
  });

  it("clamps a span that would run backwards instead of drawing it backwards", () => {
    const events = calendarEvents([row("b6", "Backwards", { properties: [["at", "2026-12-16"], ["end", "2026-12-14"]] })], SOURCE);
    expect(events[0]).toMatchObject({ start: day("2026-12-16"), end: day("2026-12-16") });
  });

  it("leaves an undated row OFF the calendar — never an invented day", () => {
    expect(calendarEvents([row("b7", "Some note")], SOURCE)).toEqual([]);
  });

  it("keeps a block one item however many sources find it, and sorts the rest", () => {
    const fromTasks = calendarEvents([row("b1", "Beta", { properties: [["at", "2026-12-14"]] })], { id: "tasks", label: rawText("Task"), query: "(task)" });
    const again = calendarEvents([row("b1", "Beta", { properties: [["at", "2026-12-14"]] })], { id: "events", label: rawText("#Event"), query: '(tag "Event")' });
    const later = calendarEvents([row("b2", "Alpha", { properties: [["at", "2026-12-15"]] })], SOURCE);
    const merged = mergeCalendarEvents([...fromTasks, ...again, ...later]);
    expect(merged.map((event) => event.id)).toEqual(["b1", "b2"]);
    expect(merged[0].source).toBe("tasks"); // the first source to name it wins
    expect(merged.map((event) => event.start)).toEqual([day("2026-12-14"), day("2026-12-15")]);
  });

  it("carries the tag that colours the chip and the marker that badges it", () => {
    const events = calendarEvents([row("b9", "Deadlift day", { properties: [["at", "2026-12-14"]], tags: ["Workout"], marker: "DOING" })], SOURCE);
    expect(events[0]).toMatchObject({ tag: "Workout", marker: "DOING" });
  });

  it("orders a day's chips by start, then title, then id — never by map order", () => {
    const events = mergeCalendarEvents([
      ...calendarEvents([row("z", "Same", { properties: [["at", "2026-12-14"]] })], SOURCE),
      ...calendarEvents([row("a", "Same", { properties: [["at", "2026-12-14"]] })], SOURCE),
      ...calendarEvents([row("m", "Earlier", { properties: [["at", "2026-12-10"], ["end", "2026-12-14"]] })], SOURCE),
    ]);
    const byDay = eventsByDay(events, [day("2026-12-14")]);
    expect(byDay.get(day("2026-12-14"))!.map((event) => event.id)).toEqual(["m", "a", "z"]);
  });

  it("keeps a deadline as its OWN fact, on the day it is due (§6.9)", () => {
    const task = row("t", "File taxes", { scheduled: "2026-12-14 Mon 09:30", deadline: "2026-12-18 Fri" });
    const [event] = calendarEvents([task], SOURCE);
    expect(event).toMatchObject({
      start: day("2026-12-14"),
      time: "09:30",
      allDay: false,
      deadline: day("2026-12-18"),
    });
    // The work bar is on the 14th and the flag is on the 18th — both are true at once.
    expect(deadlineFlags([event], day("2026-12-18")).map((e) => e.id)).toEqual(["t"]);
    expect(deadlineFlags([event], day("2026-12-14"))).toEqual([]);
  });

  it("places a timed item by its time, and marks one with no end as open (§6.9)", () => {
    const timed = calendarEvents([row("t1", "Standup", { properties: [["at", "2026-12-14 09:30"], ["end", "2026-12-14 09:45"]] })], SOURCE)[0];
    expect(timed).toMatchObject({ time: "09:30", endTime: "09:45", allDay: false });
    expect(timedLanes([timed], day("2026-12-14"))[0]).toMatchObject({ from: 9 * 60 + 30, to: 9 * 60 + 45, open: false, lane: 0, lanes: 1 });

    const open = calendarEvents([row("t2", "Focus", { properties: [["at", "2026-12-14 10:00"]] })], SOURCE)[0];
    expect(open.allDay).toBe(false);
    expect(timedLanes([open], day("2026-12-14"))[0]).toMatchObject({ from: 600, to: 630, open: true });
  });

  it("shares a busy hour side by side, and keeps an isolated item full width (§6.8)", () => {
    const events = mergeCalendarEvents([
      ...calendarEvents([row("a", "A", { properties: [["at", "2026-12-14 09:00"], ["end", "2026-12-14 11:00"]] })], SOURCE),
      ...calendarEvents([row("b", "B", { properties: [["at", "2026-12-14 10:00"], ["end", "2026-12-14 10:30"]] })], SOURCE),
      ...calendarEvents([row("c", "C", { properties: [["at", "2026-12-14 14:00"], ["end", "2026-12-14 15:00"]] })], SOURCE),
    ]);
    const byId = new Map(timedLanes(events, day("2026-12-14")).map((lane) => [lane.event.id, lane]));
    expect(byId.get("a")).toMatchObject({ lane: 0, lanes: 2 });
    expect(byId.get("b")).toMatchObject({ lane: 1, lanes: 2 });
    // C overlaps nothing, so it keeps its column: lane counts are per cluster, not per day.
    expect(byId.get("c")).toMatchObject({ lane: 0, lanes: 1 });
  });

  it("bands an all-day item and a span, and keeps them off the hour line (§6.9)", () => {
    const events = mergeCalendarEvents([
      ...calendarEvents([row("d", "Birthday", { properties: [["date", "2027-03-02"]] })], SOURCE),
      ...calendarEvents([row("trip", "Berlin", { properties: [["start", "2027-05-10"], ["end", "2027-05-13"]] })], SOURCE),
      ...calendarEvents([row("m", "Standup", { properties: [["at", "2027-05-11 09:30"], ["end", "2027-05-11 09:45"]] })], SOURCE),
    ]);
    expect(bandEvents(events, day("2027-03-02")).map((e) => e.id)).toEqual(["d"]);
    // A span shows on every day between its ends, and on none of that day's hour lines.
    expect(bandEvents(events, day("2027-05-11")).map((e) => e.id)).toEqual(["trip"]);
    expect(timedLanes(events, day("2027-05-11")).map((lane) => lane.event.id)).toEqual(["m"]);
    expect(bandEvents(events, day("2027-05-14"))).toEqual([]);
  });
  it("keeps a page's own block on the page when its date names another day (ADR 0091)", () => {
    const today = day("2026-12-15");
    const rows = [row("b1", "Tomorrow's thing", { properties: [["at", "2026-12-16 09:30"]] })];
    const events = pageDayEvents(rows, today, SOURCE);
    // Untimed on THIS day — a clock slot that is not its own would be a lie...
    expect(events[0]).toMatchObject({ id: "b1", start: today, end: today, time: null, allDay: true });
    // ...and it is in the Notes band rather than falling between the two zones and vanishing.
    expect(bandEvents(events, today).map((e) => e.id)).toEqual(["b1"]);
    expect(timedLanes(events, today)).toEqual([]);
  });

  it("keeps a member's own day and clock time when that date IS the page's day", () => {
    const today = day("2026-12-15");
    const events = pageDayEvents([row("b2", "Standup", { properties: [["at", "2026-12-15 09:30"]] })], today, SOURCE);
    expect(events[0]).toMatchObject({ start: today, end: today, time: "09:30", allDay: false });
    expect(timedLanes(events, today).map((lane) => lane.event.id)).toEqual(["b2"]);
  });

  it("keeps a span that covers the page's day a span, and homes one that misses it", () => {
    const today = day("2026-12-15");
    const covering = pageDayEvents([row("span", "Berlin", { properties: [["start", "2026-12-14"], ["end", "2026-12-16"]] })], today, SOURCE);
    expect(covering[0]).toMatchObject({ start: day("2026-12-14"), end: day("2026-12-16") });
    const missing = pageDayEvents([row("later", "Berlin", { properties: [["start", "2026-12-20"], ["end", "2026-12-22"]] })], today, SOURCE);
    expect(missing[0]).toMatchObject({ start: today, end: today, allDay: true });
  });

  it("keeps an undated note as an untimed item on the page, and never invents a day", () => {
    const today = day("2026-12-15");
    const events = pageDayEvents([row("note", "Call the garage")], today, SOURCE);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ id: "note", start: today, end: today, allDay: true, time: null });
  });

  it("shows the item on the day it is DUE, not only a ⚑ (ADR 0091)", () => {
    const due = day("2026-12-26");
    const [event] = calendarEvents([row("t", "File taxes", { scheduled: "2026-12-25 Thu 09:00", deadline: "2026-12-26 Fri 14:30" })], SOURCE);
    // The block's own day is the scheduled one; the due day is a second APPEARANCE of the one
    // block, drawn at the time the deadline itself names.
    expect(event).toMatchObject({ start: day("2026-12-25"), deadline: due, deadlineTime: "14:30" });
    expect(eventsByDay([event], [due]).get(due)!.map((e) => e.id)).toEqual(["t"]);
    expect(timedLanes([event], due)).toHaveLength(1);
    expect(timedLanes([event], due)[0]).toMatchObject({ from: 870, to: 900, open: true });
    // Never both: the due day's mark is on the hour line, not in the band.
    expect(bandEvents([event], due)).toEqual([]);
    // The ⚑ remains its own answer on that day.
    expect(deadlineFlags([event], due).map((e) => e.id)).toEqual(["t"]);
  });

  it("puts a due day with no clock time in the Notes band", () => {
    const due = day("2026-12-26");
    const [event] = calendarEvents([row("t", "File taxes", { scheduled: "2026-12-25 Thu 09:00", deadline: "2026-12-26 Fri" })], SOURCE);
    expect(timedLanes([event], due)).toEqual([]);
    expect(bandEvents([event], due).map((e) => e.id)).toEqual(["t"]);
  });

  it("draws an item once on its own day, even when that day is also its due day", () => {
    const own = day("2026-12-26");
    const [event] = calendarEvents([row("t", "File taxes", { deadline: "2026-12-26 Fri 14:30" })], SOURCE);
    expect(event.start).toBe(own);
    expect(bandEvents([event], own)).toEqual([]);
    expect(timedLanes([event], own)).toHaveLength(1);
    expect(appearsOn(event, own)).toBe(true);
    expect(dueOnly(event, own)).toBe(false);
  });

  it("marks a day the block is only due on as due-only, so no chip there is grabbed (§6.4)", () => {
    const [event] = calendarEvents([row("t", "File taxes", { scheduled: "2026-12-25 Thu 09:00", deadline: "2026-12-26 Fri 14:30" })], SOURCE);
    expect(dueOnly(event, day("2026-12-26"))).toBe(true);
    expect(dueOnly(event, day("2026-12-25"))).toBe(false);
    expect(appearsOn(event, day("2026-12-27"))).toBe(false);
  });
});

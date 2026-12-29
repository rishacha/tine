import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { rawText } from "../i18n";
import { setGraphZone } from "../journal";
import { bandEvents, calendarEvents, deadlineFlags, eventsByDay, mergeCalendarEvents, pageDayEvents, timedLanes, appearsOn, dueOnly, DEFAULT_CALENDAR_SOURCES, TAG_SOURCE_PREFIX, sourceTagName, titleWithoutTag, type CalendarSource } from "./collector";
import { dayKeyOfIso, MINUTES_PER_DAY, minutesOfDay } from "./dates";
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

  it("files a block by its CREATION (fact-time at/start/date); SCHEDULED/DEADLINE are its deadline", () => {
    // A block created on its journal page at 14:30 and scheduled (due) on the 16th: the
    // creation day+time is where it sits, the scheduled day is its DEADLINE — not its day.
    const created = row("b3", "Physio", { properties: [["at", "2026-12-14 14:30"]], scheduled: "2026-12-16 Wed" });
    const [made] = calendarEvents([created], SOURCE);
    expect(made).toMatchObject({ start: day("2026-12-14"), time: "14:30", allDay: false, deadline: day("2026-12-16") });

    // A block with only a plan time still lands on it, and that day IS its deadline.
    expect(calendarEvents([row("b4", "Scheduled only", { scheduled: "2026-12-16 Wed" })], SOURCE)[0])
      .toMatchObject({ start: day("2026-12-16"), deadline: day("2026-12-16") });

    // Fact-time order: at → start → date (the creation wins over the plan times).
    const everything = row("b5", "Everything", {
      properties: [["at", "2026-12-14"], ["start", "2026-12-13"], ["date", "2026-12-12"]],
      scheduled: "2026-12-16 Wed",
      deadline: "2026-12-17 Thu",
    });
    expect(calendarEvents([everything], SOURCE)[0]).toMatchObject({ start: day("2026-12-14"), deadline: day("2026-12-17") });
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

  it("carries a block's OWN background-colour so the chip can take the colour you picked", () => {
    // The swatch, not the soft tint: the chip border reads it directly (blockColors.ts).
    const coloured = calendarEvents([row("c1", "Gym", { properties: [["at", "2026-12-14"], ["background-color", "green"]] })], SOURCE);
    expect(coloured[0].color).toBe("#a6e3b4");
    // A block the user never coloured reports none, so the chip falls back to its tag.
    const plain = calendarEvents([row("c2", "Errand", { properties: [["at", "2026-12-14"]] })], SOURCE);
    expect(plain[0].color).toBeNull();
    // The same colour rides a page's undated note (its home-day band chip), never dropped.
    const today = day("2026-12-15");
    const note = pageDayEvents([row("c3", "Later", { properties: [["background-color", "red"]] })], today, SOURCE);
    expect(note[0]).toMatchObject({ id: "c3", allDay: true, color: "#f5a3a3" });
  });

  it("ships a `dated` default source so a marker-less scheduled/deadline block still reaches the calendar", () => {
    // A bare `(task)` matches only a block with a TODO/DOING marker, so without this source a
    // block carrying just `SCHEDULED:`/`DEADLINE:` (or a record filing itself by `at::`) reached
    // no source at all. The source names the five date fields the collector files by.
    const dated = DEFAULT_CALENDAR_SOURCES.find((source) => source.id === "dated");
    expect(dated?.query).toBe("(or (scheduled) (deadline) (property at) (property start) (property date))");
    const scheduled = calendarEvents([row("s1", "Physio", { scheduled: "2026-12-14 Mon 14:30" })], dated!);
    expect(scheduled[0]).toMatchObject({ start: day("2026-12-14"), time: "14:30", allDay: false });
    const due = calendarEvents([row("s2", "File taxes", { deadline: "2026-12-14 Mon" })], dated!);
    expect(due[0]).toMatchObject({ start: day("2026-12-14"), allDay: true });
    const expense = calendarEvents([row("s3", "Groceries", { properties: [["at", "2026-12-14 18:00"]] })], dated!);
    expect(expense[0]).toMatchObject({ start: day("2026-12-14"), time: "18:00", allDay: false });
  });

  it("reads the TAG out of a tag source's id — the colour and the chip name one spelling", () => {
    // A tag source's id and the tag it names are one fact: `TAG_SOURCE_PREFIX` is what
    // `parseCalendarSources` writes and what the defaults use, so a chip can be coloured from
    // the very tag it toggles (ADR 0087).
    expect(sourceTagName({ id: `${TAG_SOURCE_PREFIX}Event`, label: rawText("#Event"), query: "(tag \"Event\")" })).toBe("Event");
    expect(sourceTagName(DEFAULT_CALENDAR_SOURCES.find((source) => source.id === `${TAG_SOURCE_PREFIX}Workout`)!)).toBe("Workout");
    // A task state and a property are sources too, but they name no tag: there is nothing to
    // colour them by, and inventing a colour would be a second colour source.
    expect(sourceTagName(SOURCE)).toBeNull();
    expect(sourceTagName({ id: "property:at", label: rawText("at::"), query: "(property at)" })).toBeNull();
    expect(sourceTagName({ id: "dated", label: rawText("Dated"), query: "" })).toBeNull();
  });

  it("takes the tag's own text out of a chip's words, so the tag is drawn once as its badge", () => {
    // The tag may be spelled `#Name` or `#[[Name]]`, in any case; the removal leaves the block's
    // own words, tidied (the badge is what shows the tag now).
    expect(titleWithoutTag("Hello #test", "test")).toBe("Hello");
    expect(titleWithoutTag("Hello #Test", "test")).toBe("Hello");
    expect(titleWithoutTag("#test Hello", "test")).toBe("Hello");
    expect(titleWithoutTag("Hello #[[My Tag]] there", "My Tag")).toBe("Hello there");
    expect(titleWithoutTag("#test", "test")).toBe("");
    expect(titleWithoutTag("Deadlift day", "Workout")).toBe("Deadlift day");
    // A longer word that merely BEGINS with the tag is the block's own text, and stays.
    expect(titleWithoutTag("Hello #testing", "test")).toBe("Hello #testing");
    expect(titleWithoutTag("Hello", null)).toBe("Hello");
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
  it("gives a TIMED span the hour grid on the two days that own its ends, and the band between", () => {
    const events = mergeCalendarEvents([
      ...calendarEvents([row("stay", "Ginger Mysuru", { properties: [["start", "2027-02-14 14:00"], ["end", "2027-02-17 11:00"]] })], SOURCE),
    ]);
    expect(events[0]).toMatchObject({ start: day("2027-02-14"), end: day("2027-02-17"), time: "14:00", endTime: "11:00", allDay: false });
    // The check-in day runs from its own time to the end of the day; the check-out day from
    // midnight to its own time. Neither is a display default: the record names both ends. Each
    // is a SEGMENT (an `edge`), never the record's own day, so its drag is withheld.
    expect(timedLanes(events, day("2027-02-14")).map((lane) => [lane.event.id, lane.from, lane.to, lane.open, lane.edge]))
      .toEqual([["stay", 14 * 60, MINUTES_PER_DAY, false, "start"]]);
    expect(timedLanes(events, day("2027-02-17")).map((lane) => [lane.event.id, lane.from, lane.to, lane.open, lane.edge]))
      .toEqual([["stay", 0, 11 * 60, false, "end"]]);
    // The days it merely covers are the band's run of days — and no day is ever both.
    expect(bandEvents(events, day("2027-02-15")).map((e) => e.id)).toEqual(["stay"]);
    expect(bandEvents(events, day("2027-02-16")).map((e) => e.id)).toEqual(["stay"]);
    expect(bandEvents(events, day("2027-02-14"))).toEqual([]);
    expect(bandEvents(events, day("2027-02-17"))).toEqual([]);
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

  it("keeps a page's own CREATED block a TIME block on its creation day, its SCHEDULED the deadline", () => {
    // Created on this day at 09:00 and scheduled (due) on the 27th: on the creation day it is
    // a timed bar at 09:00 — NOT a chip in the All-day band — and the 27th is its deadline.
    const today = day("2026-12-25");
    const rows = [row("b1", "Do the thing", { properties: [["at", "2026-12-25 09:00"]], scheduled: "2026-12-27 Sun" })];
    const events = pageDayEvents(rows, today, SOURCE);
    expect(events[0]).toMatchObject({ id: "b1", start: today, end: today, time: "09:00", allDay: false, deadline: day("2026-12-27") });
    expect(timedLanes(events, today).map((lane) => lane.event.id)).toEqual(["b1"]);
    expect(bandEvents(events, today)).toEqual([]);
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

describe("calendar collector: a record's own clock (phase 3.9)", () => {
  // The app's frame here is Berlin, so a value written in another zone has a KNOWN reading —
  // and a value written in Berlin itself must come through untouched.
  beforeEach(() => setGraphZone("Europe/Berlin"));
  afterEach(() => setGraphZone(null));

  it("reads a zoned record in the clock it was written in, and keeps the local truth for the chip", () => {
    // 09:30 in New York (EST, UTC-5) is 14:30Z, which is 15:30 in the app's own (Berlin) frame.
    // The record goes on saying 09:30 — that is what a reader at the record's place sees.
    const events = calendarEvents([row("z1", "Call Ada", { properties: [["at", "2026-12-25 09:30"], ["tz", "America/New_York"]] })], SOURCE);
    expect(events[0]).toMatchObject({
      start: day("2026-12-25"),
      end: day("2026-12-25"),
      time: "15:30",
      zone: "America/New_York",
      localTime: "09:30",
      durationMinutes: null,
    });
    expect(events[0].zoneLabel).toMatch(/^(EST|GMT-5)$/);
    // A zone that IS the app's own frame needs no conversion at all: the record is untouched.
    const same = calendarEvents([row("z2", "Standup", { properties: [["at", "2026-12-25 09:30"], ["tz", "Europe/Berlin"]] })], SOURCE);
    expect(same[0]).toMatchObject({ time: "09:30", zone: "Europe/Berlin", localTime: null });
  });

  it("a flight is two clocks: the grid places it in the app's zone, the record prints its real length", () => {
    // Berlin 09:30 → New York 12:45 is 08:30Z → 17:45Z: 9h15m in the air, landing 18:45 in the
    // app's own frame. The clock difference (3h15m) is NOT the flight time, and the chip says both.
    const events = calendarEvents(
      [
        row("f1", "BER → JFK", {
          properties: [["at", "2026-12-25 09:30"], ["tz", "Europe/Berlin"], ["end", "2026-12-25 12:45"], ["end-tz", "America/New_York"]],
        }),
      ],
      SOURCE,
    );
    expect(events[0]).toMatchObject({
      start: day("2026-12-25"),
      end: day("2026-12-25"),
      time: "09:30",
      endTime: "18:45",
      zone: "Europe/Berlin",
      endZone: "America/New_York",
      localTime: null,
      localEndTime: "12:45",
      durationMinutes: 555,
    });
    expect(events[0].endZoneLabel).toMatch(/^(EST|GMT-5)$/);
    // The bar's own length in the app's frame agrees with the real length — one reading, not two.
    expect(minutesOfDay(events[0].endTime)! - minutesOfDay(events[0].time)!).toBe(events[0].durationMinutes);
  });

  it("carries a record whose day moves when the app's own clock reads it onto the day it happens", () => {
    // Sydney 08:00 on the 25th is 21:00Z on the 24th, which is 22:00 on the 24th in Berlin:
    // the block is recorded on the 25th and PLACED on the 24th, because the day follows the
    // instant rather than the text. The record still says the 25th — nothing was rewritten.
    const events = calendarEvents([row("z5", "Early call", { properties: [["at", "2026-12-25 08:00"], ["tz", "Australia/Sydney"]] })], SOURCE);
    expect(events[0]).toMatchObject({ start: day("2026-12-24"), time: "22:00", localTime: "08:00", zone: "Australia/Sydney" });
  });

  it("a zone the platform cannot resolve is not a zone: the record is read exactly as written", () => {
    const events = calendarEvents([row("z3", "Typo", { properties: [["at", "2026-12-25 09:30"], ["tz", "Mars/Olympus"]] })], SOURCE);
    expect(events[0]).toMatchObject({ time: "09:30", zone: null, zoneLabel: null, endZone: null, localTime: null, durationMinutes: null });
  });

  it("leaves an end unzoned when only the start declares a zone (and the reverse)", () => {
    // A zone on the start value alone cannot describe the end: the end is read in the SAME
    // clock (the record's own), which is what `end-tz` defaults to.
    const events = calendarEvents(
      [row("z4", "Meeting", { properties: [["at", "2026-12-25 09:30"], ["tz", "America/New_York"], ["end", "2026-12-25 10:30"]] })],
      SOURCE,
    );
    expect(events[0]).toMatchObject({ time: "15:30", endTime: "16:30", endZone: "America/New_York", localEndTime: "10:30", durationMinutes: 60 });
  });
});


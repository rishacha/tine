// The calendar's settings (phase 3.9) and the deadline tints that read them (§6.9): every
// value is parsed from plain-text `tine.calendar.*` properties, every malformed one leaves
// the default standing, and the fields examined are the plan's §6.3 order.
import { describe, expect, it } from "vitest";
import {
  CALENDAR_CONFIG_KEYS, CALENDAR_CONFIG_MARKER, DEFAULT_CALENDAR_CONFIG, configSources, deadlineUrgency,
  hasCalendarConfig, parseCalendarConfig, parseCalendarSources,
} from "./config";
import { DEFAULT_CALENDAR_SOURCES } from "./collector";
import { dayKeyOfIso } from "./dates";
import { rawText } from "../i18n";

const day = (iso: string): number => dayKeyOfIso(iso)!;

describe("calendar config (phase 3.9)", () => {
  it("reads the sources line into one toggle per tag, task-group and property", () => {
    const sources = parseCalendarSources("task: TODO DOING NOW WAITING; tags: #Event #Trip #Workout; property: at");
    expect(sources.map((source) => source.id)).toEqual([
      "task:TODO DOING NOW WAITING",
      "tag:Event",
      "tag:Trip",
      "tag:Workout",
      "property:at",
    ]);
    // The label is the clause the graph wrote (raw graph text, never translated); the
    // query is the engine's own spelling.
    expect(sources[1]).toMatchObject({ id: "tag:Event", query: '(tag "Event")' });
    expect(sources[1].label).toEqual({ kind: "raw", text: "#Event" });
    expect(sources[0].query).toBe("(task TODO DOING NOW WAITING)");
    expect(sources[4].query).toBe("(property at)");
  });

  it("refuses a clause that would ask for everything, and ignores an unknown kind", () => {
    expect(parseCalendarSources("tags:")).toEqual([]);
    expect(parseCalendarSources("colour: #Red")).toEqual([]);
    expect(parseCalendarSources("task:")).toEqual([{ id: "task", label: { kind: "msg", id: "calendar-source-task" }, query: "(task)" }]);
  });

  it("takes each declared setting, and ignores a malformed one", () => {
    const config = parseCalendarConfig([
      ["tine.calendar.sources", "tags: #Event"],
      ["tine.calendar.view", "Week"],
      ["tine.calendar.horizon", "6m"],
      ["tine.calendar.snap", "30"],
      ["tine.calendar.min_minutes", "20"],
      ["tine.calendar.weekends", "false"],
      ["tine.calendar.deadline_tint", "10d,3d"],
    ]);
    expect(config.view).toBe("week");
    expect(config.horizonMonths).toBe(6);
    expect(config.snapMinutes).toBe(30);
    expect(config.minMinutes).toBe(20);
    expect(config.weekends).toBe(false);
    expect(config.deadline).toEqual({ soonDays: 10, nowDays: 3 });
    expect(config.sources?.map((source) => source.id)).toEqual(["tag:Event"]);
  });

  it("keeps the default for every setting it cannot believe", () => {
    const config = parseCalendarConfig([
      ["tine.calendar.view", "decade"],
      ["tine.calendar.horizon", "3w"],
      ["tine.calendar.snap", "0"],
      ["tine.calendar.min_minutes", "100000"],
      ["tine.calendar.weekends", "maybe"],
      ["tine.calendar.deadline_tint", "2d,7d"],
    ]);
    expect(config).toEqual(DEFAULT_CALENDAR_CONFIG);
  });

  it("answers the built-in sources for a graph that declares none", () => {
    expect(configSources(DEFAULT_CALENDAR_CONFIG)).toBe(DEFAULT_CALENDAR_SOURCES);
    const declared = parseCalendarConfig([["tine.calendar.sources", "tags: #Event"]]);
    expect(configSources(declared).map((source) => source.id)).toEqual(["tag:Event"]);
  });

  it("declares a trip's tag as its own source, beside the built-in coverage it replaces", () => {
    // The graph's own settings page (pages/Calendar.md). A declared list REPLACES the built-in
    // ones, so it must restate the catch-all it means to keep: without `property: at start …`,
    // a record dated only by `start::` — an itinerary's bookings — reaches no source at all.
    const declared = parseCalendarConfig([[
      "tine.calendar.sources",
      "tags: #trip #booking #workout; property: at start date scheduled deadline; task: TODO DOING",
    ]]);
    const sources = configSources(declared);
    expect(sources.slice(0, 3)).toEqual([
      { id: "tag:trip", label: rawText("#trip"), query: '(tag "trip")' },
      { id: "tag:booking", label: rawText("#booking"), query: '(tag "booking")' },
      { id: "tag:workout", label: rawText("#workout"), query: '(tag "workout")' },
    ]);
    // The record fields the collector files by, in the same clause shape the built-ins use.
    expect(sources.filter((source) => source.id.startsWith("property:")).map((source) => source.query))
      .toEqual(["(property at)", "(property start)", "(property date)", "(property scheduled)", "(property deadline)"]);
    expect(sources.at(-1)).toEqual({ id: "task:TODO DOING", label: rawText("TODO DOING"), query: "(task TODO DOING)" });
  });

  it("finds a settings block by its own keys, in any case", () => {
    expect(hasCalendarConfig([["Tine.Calendar.Sources", "tags: #Event"]])).toBe(true);
    expect(hasCalendarConfig([[CALENDAR_CONFIG_MARKER, "true"]])).toBe(true);
    expect(hasCalendarConfig(CALENDAR_CONFIG_KEYS.map((key) => [key, "x"] as [string, string]))).toBe(true);
    expect(hasCalendarConfig([["tine.view", "calendar"], ["owner", "me"]])).toBe(false);
  });
});

describe("deadline urgency (§6.9)", () => {
  const tint = { soonDays: 7, nowDays: 2 };
  const today = day("2026-12-14");

  it("runs overdue → due → soon → far as the day approaches", () => {
    expect(deadlineUrgency(day("2026-12-13"), today, tint)).toBe("overdue");
    expect(deadlineUrgency(today, today, tint)).toBe("now");
    expect(deadlineUrgency(day("2026-12-16"), today, tint)).toBe("now");
    expect(deadlineUrgency(day("2026-12-18"), today, tint)).toBe("soon");
    expect(deadlineUrgency(day("2026-12-31"), today, tint)).toBe("far");
  });

  it("counts in the local calendar across a month and a year boundary", () => {
    expect(deadlineUrgency(day("2027-01-02"), day("2026-12-31"), tint)).toBe("now");
    expect(deadlineUrgency(day("2026-11-30"), day("2026-12-01"), tint)).toBe("overdue");
    expect(deadlineUrgency(day("2026-12-25"), day("2026-12-14"), tint)).toBe("far");
  });
});

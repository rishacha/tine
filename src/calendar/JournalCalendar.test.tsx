// The journal day page's WEEK and MONTH faces (ADR 0091): the graph's whole calendar drawn
// on the page, ANCHORED at the page's own day and marking it while it is on screen. The
// graph-wide pipeline itself is the panel's business (mocked here); what these tests pin is
// the anchor — the period a page opens on is the one ITS day belongs to — and the focus ring.
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { journalTitle, localCalendarDate, localDayKey, parseJournalTitle } from "../journal";
import { DEFAULT_CALENDAR_CONFIG } from "./config";
import type { CalendarEvent } from "./collector";
import type { FeedPage } from "../document";
import { JournalCalendar } from "./JournalCalendar";

// The mock factory runs while `./JournalCalendar` is first imported, so the config it reads
// lives in `vi.hoisted` state rather than closing over an import binding.
const state = vi.hoisted(() => ({ events: [] as unknown[], config: null as unknown }));

vi.mock("./graphEvents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./graphEvents")>()),
  createGraphCalendar: () => ({
    config: () => state.config,
    settingsPage: () => null,
    sources: () => [],
    hidden: () => new Set<string>(),
    toggleSource: () => {},
    events: () => state.events as CalendarEvent[],
    failed: () => null,
  }),
}));

beforeAll(() => initParser());
afterEach(() => {
  document.body.innerHTML = "";
  state.events = [];
});

const DAY = localCalendarDate(2026, 11, 15)!;
const dayKey = () => localDayKey(DAY);
const page = (): FeedPage => ({ name: journalTitle(DAY), kind: "journal" } as FeedPage);
const event = (id: string, start: number, time: string | null = null): CalendarEvent => ({
  id, row: {} as CalendarEvent["row"], title: id, source: "s", tag: null, color: null, marker: null,
  start, end: start, field: "at", endField: null, time, endTime: null, allDay: time === null, deadline: null, deadlineTime: null,
  zone: null, zoneLabel: null, endZone: null, endZoneLabel: null, localTime: null, localEndTime: null, durationMinutes: null,
});
const mount = (face: "week" | "month") => {
  state.config = DEFAULT_CALENDAR_CONFIG;
  const root = document.createElement("div");
  document.body.append(root);
  const fixed = () => face;
  const dispose = render(() => <JournalCalendar page={page()} face={fixed} />, root);
  return { root, dispose, title: () => root.querySelector("[data-journal-calendar-title]")!.textContent ?? "" };
};

it("names a day by a title its own parser reads back (the anchor depends on it)", () => {
  const round = parseJournalTitle(journalTitle(DAY));
  expect(round).not.toBeNull();
  expect(localDayKey(round!)).toBe(dayKey());
});

it("draws the WEEK the page's day is in, and rings that day (ADR 0091)", () => {
  state.events = [event("standup", dayKey(), "09:30")];
  const { root, dispose } = mount("week");
  expect(root.querySelectorAll("[data-calendar-column]")).toHaveLength(7);
  const focused = root.querySelectorAll("[data-calendar-column].calendar-hour-column-focus");
  expect(focused).toHaveLength(1);
  expect(focused[0].getAttribute("data-calendar-column")).toBe(String(dayKey()));
  // The graph's events are on the grid — the point of a page face is the whole graph here.
  expect(root.querySelector("[data-calendar-item='standup']")).not.toBeNull();
  dispose();
});

it("draws the MONTH the page's day is in, and rings that cell (ADR 0091)", () => {
  const { root, dispose, title } = mount("month");
  expect(root.querySelectorAll("[data-calendar-day]")).toHaveLength(42);
  expect(title()).toContain("December");
  expect(root.querySelector(`[data-calendar-day="${dayKey()}"]`)!.classList.contains("calendar-day-focus")).toBe(true);
  // Six rows of seven, always: stepping a month never changes the grid's height (phase 3.2).
  expect(root.querySelectorAll(".calendar-weekday")).toHaveLength(7);
  dispose();
});

it("steps the period as view state, leaving the anchor for a jump back", () => {
  const { root, dispose, title } = mount("month");
  expect(title()).toContain("December");
  (root.querySelector(".calendar-nav") as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(title()).toContain("November");
  dispose();
});

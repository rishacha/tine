// The journal day page's WEEK and MONTH faces (ADR 0091): the graph's whole calendar drawn
// on the page, ANCHORED at the page's own day and marking it while it is on screen. The
// graph-wide pipeline itself is the panel's business (mocked here); what these tests pin is
// the anchor — the period a page opens on is the one ITS day belongs to — and the focus ring.
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { journalTitle, localCalendarDate, localDayKey, parseJournalTitle } from "../journal";
import type { FormulaEvalRow } from "../sheet/formulaEval";
import { DEFAULT_CALENDAR_CONFIG } from "./config";
import { dayPageTitle } from "./dates";
import { journalFace, journalRevealBlock, setJournalFace, setJournalRevealBlock } from "./journalView";
import type { CalendarEvent } from "./collector";
import type { FeedPage } from "../document";
import { JournalCalendar } from "./JournalCalendar";

// The mock factory runs while `./JournalCalendar` is first imported, so the config it reads
// lives in `vi.hoisted` state rather than closing over an import binding.
const state = vi.hoisted(() => ({ events: [] as unknown[], config: null as unknown }));

// The jump into a day is `./journalView`'s own business (`Block.schedule.test.tsx` pins the
// signal side of it), so the router is a spy here — and the sheet's opener stays real-shaped
// so the rows that name a NON-journal page keep reaching it.
const opened = vi.hoisted(() => ({ openPage: vi.fn(), openQueryResult: vi.fn() }));
vi.mock("../router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../router")>()),
  openPage: opened.openPage,
}));
vi.mock("../components/QueryResultTask", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../components/QueryResultTask")>()),
  openQueryResult: opened.openQueryResult,
}));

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
  // The face is ONE session signal shared by every journal page, so a test that jumps must
  // not leak that face (or a pending reveal) into the next one.
  setJournalFace("outline");
  setJournalRevealBlock(null);
  opened.openPage.mockClear();
  opened.openQueryResult.mockClear();
});

const DAY = localCalendarDate(2026, 11, 15)!;
const dayKey = () => localDayKey(DAY);
const page = (): FeedPage => ({ name: journalTitle(DAY), kind: "journal" } as FeedPage);
const event = (id: string, start: number, time: string | null = null): CalendarEvent => ({
  id, row: {} as CalendarEvent["row"], title: id, source: "s", tag: null, color: null, marker: null,
  start, end: start, field: "at", endField: null, time, endTime: null, allDay: time === null, deadline: null, deadlineTime: null,
  zone: null, zoneLabel: null, endZone: null, endZoneLabel: null, localTime: null, localEndTime: null, durationMinutes: null,
});
/** An event whose block lives on a page of the given kind — what a chip click navigates by.
 *  `home` is the day that page names, when it differs from the day the chip stands for. */
const eventOn = (id: string, day: number, kind: "journal" | "page" = "journal", home = day): CalendarEvent => ({
  ...event(id, day),
  row: { id, page: kind === "journal" ? dayPageTitle(home) : "Projects", kind } as FormulaEvalRow,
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

// A Week/Month chip lives on ANOTHER day's page (ADR 0091), and the face signal OUTLIVES the
// page it was set on: opening that page ALONE would leave the face on Month, re-draw the grid
// it was clicked from and show nothing of the block. So a chip that names a journal record must
// LAND on the block — that day's Day face, the block revealed — exactly as a SCHEDULED/DEADLINE
// chip does (`openJournalDayForDate`, the same jump).
it("lands a MONTH chip on its block's own day, on the Day face, with the block revealed", () => {
  const other = localCalendarDate(2026, 11, 25)!;
  state.events = [eventOn("block-25", localDayKey(other))];
  const { root, dispose } = mount("month");
  (root.querySelector("[data-calendar-item='block-25']") as HTMLElement).click();
  expect(opened.openPage).toHaveBeenCalledWith(journalTitle(other), "journal");
  expect(journalFace()).toBe("day");
  expect(journalRevealBlock()).toBe("block-25");
  dispose();
});

it("lands a WEEK chip by the same rule (both faces share one opener)", () => {
  // A day in the page's OWN week (the page is the 15th), so the chip is on the grid.
  const other = localCalendarDate(2026, 11, 16)!;
  state.events = [eventOn("block-16", localDayKey(other))];
  const { root, dispose } = mount("week");
  (root.querySelector("[data-calendar-item='block-16']") as HTMLElement).click();
  expect(opened.openPage).toHaveBeenCalledWith(journalTitle(other), "journal");
  expect(journalFace()).toBe("day");
  expect(journalRevealBlock()).toBe("block-16");
  dispose();
});

it("lands on the block's own home day when its date names a different day", () => {
  // A block typed on the page's day (the 15th) whose date field says the 25th: the chip stands
  // on the 25th but the BLOCK is on the 15th, which is the only day the reveal can find it in.
  const shown = localCalendarDate(2026, 11, 25)!;
  const home = localCalendarDate(2026, 11, 15)!;
  state.events = [eventOn("block-x", localDayKey(shown), "journal", localDayKey(home))];
  const { root, dispose } = mount("month");
  (root.querySelector("[data-calendar-item='block-x']") as HTMLElement).click();
  expect(opened.openPage).toHaveBeenCalledWith(journalTitle(home), "journal");
  expect(journalRevealBlock()).toBe("block-x");
  dispose();
});

it("lands a day number on that day's journal, on its Day face (ADR 0091)", () => {
  const other = localCalendarDate(2026, 11, 25)!;
  const { root, dispose } = mount("month");
  (root.querySelector(`[data-calendar-day="${localDayKey(other)}"] .calendar-day-number`) as HTMLElement).click();
  expect(opened.openPage).toHaveBeenCalledWith(journalTitle(other), "journal");
  expect(journalFace()).toBe("day");
  // A day number names no block, so nothing is left waiting to be revealed.
  expect(journalRevealBlock()).toBeNull();
  dispose();
});

it("leaves a chip on a NON-journal page to the sheet's own opener", () => {
  const other = localCalendarDate(2026, 11, 25)!;
  state.events = [eventOn("proj", localDayKey(other), "page")];
  const { root, dispose } = mount("month");
  (root.querySelector("[data-calendar-item='proj']") as HTMLElement).click();
  expect(opened.openQueryResult).toHaveBeenCalledTimes(1);
  expect(opened.openPage).not.toHaveBeenCalled();
  dispose();
});

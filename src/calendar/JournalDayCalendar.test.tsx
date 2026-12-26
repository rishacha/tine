// The journal day page's calendar face (ADR 0091): the day's items — the SAME blocks the
// Outline shows, PLUS the graph's projections onto that day (the pipeline the Week/Month
// faces and the sidebar panel read) — placed by their own times. A block with a clock time is
// on the hour line; an untimed block (with or without a date) is in the all-day (Notes) band;
// and the page's own name names the day, so the Day face and the Outline cannot disagree
// about membership, and the day cannot disagree with the week it sits in.
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { resetStore, type FeedPage } from "../document";
import { loadSingle } from "../document/workingSet";
import { journalTitle, localCalendarDate, localDayKey } from "../journal";
import { DEFAULT_CALENDAR_CONFIG } from "./config";
import { journalRevealBlock, setJournalRevealBlock } from "./journalView";
import type { CalendarEvent } from "./collector";
import { JournalDayCalendar } from "./JournalDayCalendar";

const { openQueryResult } = vi.hoisted(() => ({ openQueryResult: vi.fn() }));
vi.mock("../components/QueryResultTask", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../components/QueryResultTask")>()),
  openQueryResult,
}));

// The graph-wide pipeline itself is the panel's business (mocked here, exactly as the
// Week/Month face's test mocks it); what the Day face adds is the UNION with the page's own
// blocks, and that union is what these tests pin.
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
  resetStore();
  document.body.innerHTML = "";
  state.events = [];
  setJournalRevealBlock(null);
});

const day = localDayKey(localCalendarDate(2026, 11, 15)!);
state.config = DEFAULT_CALENDAR_CONFIG;
const event = (id: string, start: number, time: string | null = null): CalendarEvent => ({
  id, row: {} as CalendarEvent["row"], title: id, source: "s", tag: null, color: null, marker: null,
  start, end: start, field: "at", endField: null, time, endTime: null, allDay: time === null, deadline: null, deadlineTime: null,
  zone: null, zoneLabel: null, endZone: null, endZoneLabel: null, localTime: null, localEndTime: null, durationMinutes: null,
});
const onGridOf = (root: ParentNode, id: string) => root.querySelector(`[data-calendar-column] [data-calendar-item='${id}']`);

const dayName = () => journalTitle(localCalendarDate(2026, 11, 15)!);

function loadDay(blocks: { id: string; raw: string; properties?: [string, string][]; scheduled?: string; deadline?: string }[]): FeedPage {
  const name = dayName();
  loadSingle({
    name, kind: "journal", title: name, format: "md", pre_block: null,
    blocks: blocks.map((b) => ({
      id: b.id, raw: b.raw, collapsed: false, children: [],
      ...(b.properties ? { properties: b.properties } : {}),
      ...(b.scheduled ? { scheduled: b.scheduled } : {}),
      ...(b.deadline ? { deadline: b.deadline } : {}),
    })),
  });
  return { name, kind: "journal", title: name, roots: blocks.map((b) => b.id), format: "md", readOnly: false, guide: false, preBlock: null } as FeedPage;
}

it("draws ONE day column, not seven (the day face is a single day)", () => {
  const page = loadDay([{ id: "s", raw: "Standup\nat:: 2026-12-15 09:30", properties: [["at", "2026-12-15 09:30"]] }]);
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <JournalDayCalendar page={page} roots={() => page.roots} />, root);
  expect(root.querySelectorAll("[data-calendar-column]")).toHaveLength(1);
  expect(root.querySelectorAll("[data-calendar-band-day]")).toHaveLength(1);
  dispose();
});

it("puts a timed block on the hour line and an undated note in the Notes band", () => {
  const page = loadDay([
    { id: "s", raw: "Standup\nat:: 2026-12-15 09:30", properties: [["at", "2026-12-15 09:30"]] },
    { id: "note", raw: "Call the garage about the car" },
  ]);
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <JournalDayCalendar page={page} roots={() => page.roots} />, root);
  const column = root.querySelector("[data-calendar-column]")!;
  // The timed block is a bar; the undated note is NOT on the hour line.
  expect(column.querySelector("[data-calendar-item='s']")).not.toBeNull();
  expect(column.querySelector("[data-calendar-item='note']")).toBeNull();
  // The undated note IS in the band (its home day is this page), and the timed one is not.
  const band = root.querySelector("[data-calendar-band-day]")!;
  expect(band.textContent).toContain("Call the garage about the car");
  expect(band.textContent).not.toContain("Standup");
  // The day's blocks also render as a REAL editable outline below the grid (ADR 0091).
  const list = root.querySelector("[data-journal-day-list]")!;
  expect(list.querySelector(".outline-list, .ls-block, [data-block-id]")).not.toBeNull();
  dispose();
});

it("puts a page's OWN SCHEDULED block on the hour line — a schedule IS a time (ADR 0091)", () => {
  // The block carries `SCHEDULED:` (OG's spelling) and the DTO seeds the facet, exactly as a
  // real page load ships it. It must be a timed bar, not an untimed Notes chip.
  const page = loadDay([{ id: "s", raw: "Do the thing\nSCHEDULED: <2026-12-15 Mon 09:30>", scheduled: "2026-12-15 Mon 09:30" }]);
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <JournalDayCalendar page={page} roots={() => page.roots} />, root);
  expect(onGridOf(root, "s")).not.toBeNull();
  expect(root.querySelector("[data-calendar-band-day]")!.textContent).not.toContain("Do the thing");
  dispose();
});

it("edits on a plain chip click and navigates only with a modifier (ADR 0091)", () => {
  const page = loadDay([{ id: "s", raw: "Standup\nat:: 2026-12-15 09:30", properties: [["at", "2026-12-15 09:30"]] }]);
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <JournalDayCalendar page={page} roots={() => page.roots} />, root);
  const chip = root.querySelector("[data-calendar-item='s']") as HTMLElement;
  // A modifier click navigates (a tab, the sidebar) — the sheet's own split.
  openQueryResult.mockClear();
  chip.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
  expect(openQueryResult).toHaveBeenCalledTimes(1);
  // A plain click does NOT navigate: it starts editing the block instead.
  openQueryResult.mockClear();
  chip.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(openQueryResult).not.toHaveBeenCalled();
  dispose();
  document.body.innerHTML = "";
});

it("draws the graph's projections onto the day, not only the page's own blocks (ADR 0091)", () => {
  // A record dated today but homed on a domain page (the demo's train-ticket shape): the page
  // holds none of it, yet the day it names must show it — the week face already does.
  const page = loadDay([]);
  state.events = [event("train", day, "07:40")];
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <JournalDayCalendar page={page} roots={() => page.roots} />, root);
  expect(onGridOf(root, "train")).not.toBeNull();
  expect(root.querySelector("[data-calendar-band-day]")!.textContent).not.toContain("train");
  dispose();
});

it("keeps ONE chip when the page and the graph both name the same block", () => {
  const page = loadDay([{ id: "s", raw: "Standup\nat:: 2026-12-15 09:30", properties: [["at", "2026-12-15 09:30"]] }]);
  state.events = [event("s", day, "09:30")];
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <JournalDayCalendar page={page} roots={() => page.roots} />, root);
  expect(root.querySelectorAll("[data-calendar-item='s']")).toHaveLength(1);
  dispose();
});

it("keeps a page's own block whose date names ANOTHER day — the band, never dropped (ADR 0091)", () => {
  const page = loadDay([{ id: "x", raw: "Tomorrow's thing\nat:: 2026-12-16 09:30", properties: [["at", "2026-12-16 09:30"]] }]);
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <JournalDayCalendar page={page} roots={() => page.roots} />, root);
  expect(root.querySelector("[data-calendar-band-day]")!.textContent).toContain("Tomorrow's thing");
  expect(onGridOf(root, "x")).toBeNull();
  dispose();
});

it("opens a projected chip, whose block lives on another page (ADR 0091)", () => {
  const page = loadDay([]);
  state.events = [event("train", day, "07:40")];
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <JournalDayCalendar page={page} roots={() => page.roots} />, root);
  const chip = onGridOf(root, "train") as HTMLElement;
  openQueryResult.mockClear();
  chip.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(openQueryResult).toHaveBeenCalledTimes(1);
  dispose();
});

it("reveals the block a SCHEDULED/DEADLINE jump aimed at, then forgets it (ADR 0091)", async () => {
  // The chip's Cmd/Ctrl-click set this before navigating; the Day face scrolls to the chip and
  // flashes it once, then clears the request so a later visit never re-flashes.
  const page = loadDay([]);
  state.events = [event("train", day, "07:40")];
  setJournalRevealBlock("train");
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <JournalDayCalendar page={page} roots={() => page.roots} />, root);
  await vi.waitFor(() => {
    expect(root.querySelector("[data-calendar-item='train']")?.classList.contains("calendar-item-flash")).toBe(true);
  });
  expect(journalRevealBlock()).toBeNull();
  dispose();
});


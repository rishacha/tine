// The journal day page's calendar face (ADR 0091): the SAME blocks the Outline shows,
// placed by their own times. A block with a clock time is on the hour line; an untimed
// block (with or without a date) is in the all-day (Notes) band; and the page's own name
// names the day, so the Day face and the Outline cannot disagree about membership.
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { resetStore, type FeedPage } from "../document";
import { loadSingle } from "../document/workingSet";
import { journalTitle, localCalendarDate } from "../journal";
import { JournalDayCalendar } from "./JournalDayCalendar";

const { openQueryResult } = vi.hoisted(() => ({ openQueryResult: vi.fn() }));
vi.mock("../components/QueryResultTask", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../components/QueryResultTask")>()),
  openQueryResult,
}));

beforeAll(() => initParser());
afterEach(() => {
  resetStore();
  document.body.innerHTML = "";
});

const dayName = () => journalTitle(localCalendarDate(2026, 11, 15)!);

function loadDay(blocks: { id: string; raw: string; properties?: [string, string][] }[]): FeedPage {
  const name = dayName();
  loadSingle({
    name, kind: "journal", title: name, format: "md", pre_block: null,
    blocks: blocks.map((b) => ({ id: b.id, raw: b.raw, collapsed: false, children: [], ...(b.properties ? { properties: b.properties } : {}) })),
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

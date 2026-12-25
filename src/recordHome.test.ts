// A record's home (`.plans/lifeos.md` §2.4, ADR 0091): a block's place in time is one
// fact — its home day — and the day is the single home for every timed ROOT block. A
// block whose fact-time names another day moves there (never a copy); a nested child
// keeps its parent's page, and a plan-time (`scheduled`/`deadline`) never moves it.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { initParser } from "./render/parse";
import { backend } from "./backend";
import { childIds, loadFeed, pageByName, resetStore, node as docNode } from "./document";
import { bindTestHost } from "./document/host/wiring.test.support";
import { factDayTitle, recordTimestampKey, rehomeRecordToTimestampDay, timestampDayTitle } from "./recordHome";
import { writeFieldVisibly } from "./sheet/fields";
import { setToasts, toasts } from "./toasts";
import { journalTitle, localCalendarDate } from "./journal";
import type { BlockDto, PageDto, PageKind } from "./types";

let serial = 0;
/** A block as the BACKEND ships it: the raw text AND the facets it parsed from it. A
 *  DTO seeds the store's facet cache, so a fixture that omits them reads as a block
 *  with no properties and no tags at all. */
const record = (
  raw: string,
  fields: [string, string][] = [],
  tags: string[] = [],
  children: BlockDto[] = [],
): BlockDto => ({
  id: `rh-${++serial}`, raw, collapsed: false, children,
  ...(fields.length ? { properties: fields } : {}),
  ...(tags.length ? { tags } : {}),
});
const file = (
  name: string,
  kind: PageKind,
  blocks: BlockDto[],
  preBlock: string | null = null,
): PageDto & { id: string; rev: string } => ({
  id: `files/${name.replace(/\W+/g, "_")}.md`, name, title: name, kind, pre_block: preBlock,
  rev: `rev-${++serial}`, blocks,
});
const rawsOn = (name: string) => pageByName(name)?.roots.map((id) => docNode(id)?.raw) ?? [];
const day15 = () => journalTitle(localCalendarDate(2026, 11, 15)!);
const EXPENSE_SCHEMA = "tine.fields:: at=datetime;amount=number";

beforeAll(() => initParser());
beforeEach(async () => {
  serial = 0;
  resetStore();
  setToasts([]);
  // The target day has no file yet: `admitPageFile` synthesizes it from `emptyPage`.
  vi.spyOn(backend(), "getPage").mockResolvedValue(null);
  await bindTestHost();
});
afterEach(() => {
  vi.restoreAllMocks();
  resetStore();
});

/** The class page (its schema) plus the journal day holding the record under test. */
function loadRecords(records: BlockDto[], schema = EXPENSE_SCHEMA): void {
  loadFeed([file("Expense", "page", [record("Expense")], schema), file("Dec 14th, 2026", "journal", records)]);
}
const ticket = (at: string, raw = `Train ticket #Expense\nat:: ${at}\namount:: 24.00`) =>
  record(raw, [["at", at], ["amount", "24.00"]], ["Expense"]);

it("reads the record's timestamp key and day from the class's schema", () => {
  loadFeed([
    file("Expense", "page", [record("Expense")], EXPENSE_SCHEMA),
    file("Plan", "page", [record("Plan")], "tine.fields:: at=text"),
    file("Workout", "page", [record("Workout")], "tine.fields:: sets=number"),
  ]);
  // `at` is the record's timestamp only when the class TYPES it as a date.
  expect(recordTimestampKey(["Expense"])).toBe("at");
  expect(recordTimestampKey(["Plan"])).toBeNull();
  expect(recordTimestampKey(["Workout"])).toBeNull();
  expect(timestampDayTitle("2026-12-15 07:40:05")).toBe(day15());
  expect(timestampDayTitle("2026-12-15")).toBe(day15());
  expect(timestampDayTitle("later")).toBeNull();
});

it("moves the record into its timestamp's journal day — one block, one toast", async () => {
  // Written in Dec 14th's journal, timestamped the 15th: the record belongs to the day it
  // names, so the one block moves there (and nowhere else — no copy stays behind).
  loadRecords([ticket("2026-12-15 07:40:00")]);
  const id = pageByName("Dec 14th, 2026")!.roots[0];

  expect(await rehomeRecordToTimestampDay(id)).toBe(true);

  expect(rawsOn("Dec 14th, 2026")).toEqual([]);
  expect(pageByName(day15())?.kind).toBe("journal");
  expect(rawsOn(day15())).toContain("Train ticket #Expense\nat:: 2026-12-15 07:40:00\namount:: 24.00");
  expect(toasts().some((toast) => toast.message.includes(day15()))).toBe(true);
});

it("leaves a record alone when the class declares no timestamped `at`", async () => {
  loadRecords([ticket("2026-12-15 07:40:00")], "tine.fields:: at=text;amount=number");
  const id = pageByName("Dec 14th, 2026")!.roots[0];
  expect(await rehomeRecordToTimestampDay(id)).toBe(false);
  expect(rawsOn("Dec 14th, 2026")).toHaveLength(1);
});

it("leaves a record alone when its timestamp still names its own day", async () => {
  loadRecords([ticket("2026-12-14 07:40:00")]);
  const id = pageByName("Dec 14th, 2026")!.roots[0];
  expect(await rehomeRecordToTimestampDay(id)).toBe(false);
  expect(rawsOn("Dec 14th, 2026")).toHaveLength(1);
});

it("re-homes the record when the timestamp is edited through the one field write", async () => {
  // Every door the user has for a property value — the panel, the sheet cell, the date
  // picker — reaches the block through `writeFieldVisibly`, so the move must hang off
  // that one write and not off any single control.
  loadRecords([ticket("2026-12-14 07:40:00")]);
  const id = pageByName("Dec 14th, 2026")!.roots[0];

  expect(writeFieldVisibly(id, "prop:at", "2026-12-15 09:05:00")).toBe(true);

  await vi.waitFor(() => expect(rawsOn(day15())).toContain("Train ticket #Expense\nat:: 2026-12-15 09:05:00\namount:: 24.00"));
  expect(rawsOn("Dec 14th, 2026")).toEqual([]);
});

it("moves a domain-page record into its day too (ADR 0091 lifts the journal-only scope)", async () => {
  // ADR 0091: the day is the single physical home for every timed root block, so a
  // record on a domain page (inventory, loan, trip) re-homes just like a journal one.
  loadFeed([
    file("Expense", "page", [record("Expense")], EXPENSE_SCHEMA),
    file("Inventory", "page", [record("Bike #Expense\nat:: 2026-12-15 07:40:00", [["at", "2026-12-15 07:40:00"]], ["Expense"])]),
  ]);
  const id = pageByName("Inventory")!.roots[0];
  expect(await rehomeRecordToTimestampDay(id)).toBe(true);
  expect(rawsOn("Inventory")).toEqual([]);
  expect(rawsOn(day15())).toContain("Bike #Expense\nat:: 2026-12-15 07:40:00");
});

it("never moves a nested child — it keeps its parent's page (ADR 0091)", async () => {
  // A dated block nested under another block is part of the parent's record; it must
  // not be ripped out to its own day. Only a page ROOT re-homes.
  loadFeed([
    file("Expense", "page", [record("Expense")], EXPENSE_SCHEMA),
    file("Dec 14th, 2026", "journal", [
      record("Trip #Trip\nstart:: 2026-12-14", [], ["Trip"], [
        record("Fly out #Expense\nat:: 2026-12-15 06:00:00", [["at", "2026-12-15 06:00:00"]], ["Expense"]),
      ]),
    ]),
  ]);
  const tripId = pageByName("Dec 14th, 2026")!.roots[0];
  const childId = childIds(tripId)[0];
  expect(docNode(childId)?.parent).toBe(tripId);
  expect(await rehomeRecordToTimestampDay(childId)).toBe(false);
  expect(rawsOn(day15())).toEqual([]);
});

it("moves a root block whose fact-time is a span start or a date (ADR 0091)", async () => {
  loadFeed([
    file("Event", "page", [record("Event")], "tine.fields:: start=date;end=date"),
    file("Planning", "page", [
      record("Conference #Event\nstart:: 2026-12-16", [["start", "2026-12-16"]], ["Event"]),
    ]),
  ]);
  const day16 = journalTitle(localCalendarDate(2026, 11, 16)!);
  const id = pageByName("Planning")!.roots[0];
  expect(await rehomeRecordToTimestampDay(id)).toBe(true);
  expect(rawsOn("Planning")).toEqual([]);
  expect(rawsOn(day16)).toContain("Conference #Event\nstart:: 2026-12-16");
});

it("reads the fact-day spine: at, then start, then date (ADR 0091)", () => {
  // The first whole-ISO value wins; a non-date is skipped; none ⇒ no fact-day.
  expect(factDayTitle([null, "2026-12-15", null])).toBe(day15());
  expect(factDayTitle(["not a date", "2026-12-15"])).toBe(day15());
  expect(factDayTitle([null, null, "2026-12-16 09:00:00"])).toBe(journalTitle(localCalendarDate(2026, 11, 16)!));
  expect(factDayTitle([null, null, null])).toBeNull();
});


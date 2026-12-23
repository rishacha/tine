// A record's home (`.plans/lifeos.md` §2.4, ADR 0087): the class declares the timestamp
// (`at=datetime`), and setting it to another day moves the ONE block into that day's
// journal — never a copy, and never a block whose home is a domain page.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { initParser } from "./render/parse";
import { backend } from "./backend";
import { loadFeed, pageByName, resetStore, node as docNode } from "./document";
import { bindTestHost } from "./document/host/wiring.test.support";
import { recordTimestampKey, rehomeRecordToTimestampDay, timestampDayTitle } from "./recordHome";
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
): BlockDto => ({
  id: `rh-${++serial}`, raw, collapsed: false, children: [],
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

it("never moves a record whose home is a domain page (§2.4)", async () => {
  loadFeed([
    file("Expense", "page", [record("Expense")], EXPENSE_SCHEMA),
    file("Inventory", "page", [record("Bike #Expense\nat:: 2026-12-15 07:40:00", [["at", "2026-12-15 07:40:00"]], ["Expense"])]),
  ]);
  const id = pageByName("Inventory")!.roots[0];
  expect(await rehomeRecordToTimestampDay(id)).toBe(false);
  expect(rawsOn("Inventory")).toHaveLength(1);
});


// The click-to-type path (ADR 0091): a click on an empty calendar slot creates an EMPTY
// block on that day and stamps its `at::`, returning the id so the caller focuses its
// editor — "click a time slot, start editing". The write goes through the document layer's
// own capture writer, so what is pinned here is the block that lands and its timestamp.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { initParser } from "../render/parse";
import { backend } from "../backend";
import { blockProperty, node as docNode, resetStore } from "../document";
import { bindTestHost } from "../document/host/wiring.test.support";
import { createSlotBlock } from "./create";
import { dayKeyOfIso, dayPageTitle, type DayKey } from "./dates";

beforeAll(() => initParser());
beforeEach(async () => {
  resetStore();
  // The day has no file yet: `appendToJournalDay` synthesizes it from `emptyPage`.
  vi.spyOn(backend(), "getPage").mockResolvedValue(null);
  await bindTestHost();
});
afterEach(() => {
  vi.restoreAllMocks();
  resetStore();
});

const day = (iso: string): DayKey => dayKeyOfIso(iso)!;

it("creates an empty block at the slot's clock time and stamps its at::", async () => {
  const id = await createSlotBlock({ day: day("2026-12-15"), minutes: 570 });
  expect(id).not.toBeNull();
  expect(blockProperty(id!, "at")).toBe("2026-12-15 09:30");
  // The block lives on that day's page — the day is its home (ADR 0091).
  expect(docNode(id!)?.page).toBe(dayPageTitle(day("2026-12-15")));
});

it("writes a bare date for an all-day slot (no clock time)", async () => {
  const id = await createSlotBlock({ day: day("2026-12-15"), minutes: null });
  expect(blockProperty(id!, "at")).toBe("2026-12-15");
});

// Every block created on a JOURNAL page is a "creation" (ADR 0091): it is stamped with its
// creation time as the ordinary `at::` property — the journal day plus the current clock,
// the same record timestamp the calendar writes — and that property is editable like any
// other. A block created on a plain page has no day, so nothing is stamped. The stamp rides
// the creation's own store write, so it is ONE undo unit.
import { afterEach, beforeAll, expect, it } from "vitest";
import { initParser } from "../../render/parse";
import { clearSeededFacets } from "../../render/facets";
import { insertEmptyChildBlock, mergeWithPrev, resetStore, splitBlock } from "..";
import { doc } from "../model";
import { loadSingle } from "../workingSet";
import type { PageDto } from "../../types";

beforeAll(async () => { await initParser(); });
afterEach(() => resetStore());

const STAMP = /at:: \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

function openPage(kind: "page" | "journal", blocks: PageDto["blocks"]): string {
  const name = kind === "journal" ? "2026_10_19" : "P";
  loadSingle({ name, kind, title: name, pre_block: null, format: "md", blocks });
  clearSeededFacets();
  return name;
}
const block = (id: string, raw: string) => ({ id, raw, collapsed: false, children: [] });
const rootsOf = (name: string) => doc.pages.find((p) => p.name === name)!.roots;

it("stamps a creation time on the block Enter creates on a journal page", () => {
  const name = openPage("journal", [block("b1", "Do the thing")]);
  splitBlock("b1", "Do the thing".length);
  const created = doc.byId[rootsOf(name)[1]].raw;
  expect(created).toMatch(STAMP);
  // The property is real and editable, not engine-only: it names the journal's own day.
  expect(created).toContain("at:: 2026-10-19 ");
});

it("Backspace on the block Enter just created discards the stamp, not the block above it", () => {
  const name = openPage("journal", [block("b1", "First")]);
  splitBlock("b1", "First".length);
  const created = rootsOf(name)[1];
  expect(doc.byId[created].raw).toMatch(STAMP);

  expect(mergeWithPrev(created)).toBe(true);
  // The stamp belongs to the block that was created, so it dies with it: the survivor keeps
  // its own raw and gains no metadata the block above it never had.
  expect(doc.byId.b1.raw).toBe("First");
  expect(rootsOf(name)).toEqual(["b1"]);
});

it("stamps a creation time on a new child block on a journal page", () => {
  openPage("journal", [block("b1", "Parent")]);
  const child = insertEmptyChildBlock("b1", 0)!;
  expect(child).toBeTruthy();
  expect(doc.byId[child]!.raw).toMatch(STAMP);
});

it("does NOT stamp a block created on a plain page (there is no day to name)", () => {
  const name = openPage("page", [block("b1", "x")]);
  splitBlock("b1", 1);
  expect(doc.byId[rootsOf(name)[1]].raw).toBe("");
});

it("stamps a new empty block at the very end of a journal page in the natural property shape", () => {
  const name = openPage("journal", [block("b1", "Task")]);
  splitBlock("b1", "Task".length); // Enter at the end → a new empty block
  const created = doc.byId[rootsOf(name)[1]].raw;
  // The body is empty, so the property is the block's only line (the shape the file parser
  // yields for `- \n  at:: …`, the same one the calendar's click-to-type writes).
  expect(created.startsWith("\nat:: 2026-10-19 ")).toBe(true);
  expect(created).toMatch(STAMP);
});

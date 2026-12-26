// The editor's hide policy for the keys a DEDICATED ZONE owns (tagColumnHide.ts): the tag page's
// declared columns, Tine's record keys, and — ADR 0095 — the block's own `tags::` line, which the
// panel's tags row (and the tag chips) edits. Two exemptions keep a buffer that has no other
// editor working: the page's own property block, and a block that is nothing but properties.
import { describe, expect, it } from "vitest";
import { tagColumnHide } from "./tagColumnHide";

const props = (...pairs: [string, string][]) => pairs;

describe("tagColumnHide", () => {
  it("hides the block's own `tags` row, so the panel's tags row is its one text editor", () => {
    expect(tagColumnHide([], props(["tags", "a, b"]))).toEqual({ kind: "configured", keys: ["tags"] });
  });

  it("keeps the `tags` row when the buffer would have nothing else (a properties-only block)", () => {
    // The person's `tags::` is kept; Tine's own stamp is still hidden.
    expect(tagColumnHide([], props(["tags", "a, b"]), { keepTagsLine: true })).toBeNull();
    expect(tagColumnHide([], props(["tags", "a"], ["at", "2026-12-26 09:00"]), { keepTagsLine: true }))
      .toEqual({ kind: "configured", keys: ["at"] });
  });

  it("still hides Tine's record keys, and only a key the block actually carries", () => {
    expect(tagColumnHide([], props(["at", "2026-12-26 09:00"], ["status", "done"])))
      .toEqual({ kind: "configured", keys: ["at"] });
    // An ordinary block (no record key, no `tags::`, no declared column) keeps the base policy.
    expect(tagColumnHide([], props(["status", "done"]))).toBeNull();
  });

  it("marks the sheet-cell projection, so a cell editor and the ordinary editor agree", () => {
    expect(tagColumnHide([], props(["tags", "a"]), { sheetCell: true }))
      .toEqual({ kind: "configured", keys: ["tags"], sheet_cell: true });
  });
});
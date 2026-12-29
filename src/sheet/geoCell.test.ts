import { describe, expect, it } from "vitest";
import { cellView } from "./cellPresentation";
import type { FieldValue } from "./fields";

// ADR 0098: a column declared `geo` is a PLACE column — the cell shows the words a person put
// beside the pair (their label), else the pair itself, and never a tile or a component: the
// square is the cell renderer's own affordance.
const value = (text: string): FieldValue => ({ raw: text, text });

describe("a geo column's cell", () => {
  it("shows the label a person wrote, else the pair", () => {
    expect(cellView("prop:place", "geo", value("12.9716, 77.5946 @ Mysuru Palace")))
      .toEqual({ k: "plain", text: "Mysuru Palace" });
    expect(cellView("prop:place", "geo", value("12.9716, 77.5946")))
      .toEqual({ k: "plain", text: "12.97160, 77.59460" });
  });

  it("leaves a value that is not a place as the text it is", () => {
    expect(cellView("prop:place", "geo", value("near the palace")))
      .toEqual({ k: "inline", text: "near the palace" });
  });

  it("leaves an UNdeclared column alone, even when the value is a pair", () => {
    // The declared type is the contract: a text column that happens to hold a pair keeps its
    // ordinary cell, so nothing in an existing graph changes meaning.
    expect(cellView("prop:note", "text", value("12.9716, 77.5946")))
      .toEqual({ k: "inline", text: "12.9716, 77.5946" });
  });
});

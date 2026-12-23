import { describe, expect, it } from "vitest";
import { cellView } from "./cellPresentation";

const UUID = "6650b2a4-0000-4000-8000-000000000004";
const value = (text: string) => ({ text, raw: text });

describe("cellView — a ref cell (LifeOS §11.4)", () => {
  it("shows the resolved display path when a resolver is supplied", () => {
    expect(cellView("prop:category", "ref", value(`((${UUID}))`), null, () => ({ kind: "resolved", path: "Food › Restaurants" })))
      .toEqual({ k: "inline", text: "Food › Restaurants" });
  });

  it("shows the visible ⚠ state when the vocabulary knows the id is absent (§11.5)", () => {
    const view = cellView("prop:category", "ref", value(`((${UUID}))`), null, () => ({ kind: "missing" }));
    expect(view.k).toBe("error");
    expect(view).toEqual({ k: "error", message: expect.stringContaining("not in the vocabulary") });
  });

  it("keeps the raw ((id)) when no resolver is supplied (the static export path)", () => {
    expect(cellView("prop:category", "ref", value(`((${UUID}))`)))
      .toEqual({ k: "inline", text: `((${UUID}))` });
  });

  it("falls back to the raw ((id)) when the id does not resolve", () => {
    expect(cellView("prop:category", "ref", value(`((${UUID}))`), null, () => null))
      .toEqual({ k: "inline", text: `((${UUID}))` });
  });

  it("still renders a [[page]] value as inline text", () => {
    expect(cellView("prop:category", "ref", value("[[Food]]"))).toEqual({ k: "inline", text: "[[Food]]" });
  });

  it("leaves non-ref field types unchanged", () => {
    expect(cellView("prop:done", "checkbox", value("true"))).toEqual({ k: "check", checked: true });
    expect(cellView("prop:qty", "number", value("3"))).toEqual({ k: "inline", text: "3" });
  });
});

describe("cellView — a rollup's sum/skip disclosure (LifeOS §9.4)", () => {
  it("reports the skipped children BESIDE the number, never inside it", () => {
    const view = cellView("formula:volume", undefined, null, { kind: "number", value: 5360, disclosure: { skipped: 2 } });
    // The value text stays the bare number, so a footer summing this column still reads it.
    expect(view).toEqual({ k: "plain", text: "5360", note: expect.stringContaining("2 non-numeric skipped") });
  });

  it("keeps a plain formula number's cell exactly as it was when nothing was skipped", () => {
    expect(cellView("formula:volume", undefined, null, { kind: "number", value: 5360 })).toEqual({ k: "plain", text: "5360" });
  });
});

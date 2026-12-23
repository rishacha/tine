import { describe, expect, it } from "vitest";
import { buildVocabIndex } from "./index";
import { parseVocabulary, type VocabSourceNode } from "./parser";
import { refPickerOptions, stepOption, REF_PICKER_LIMIT } from "./pickerModel";

const FOOD = "6650b2a1-0000-4000-8000-000000000001";
const DINING = "6650b2a3-0000-4000-8000-000000000003";
const RESTAURANTS = "6650b2a4-0000-4000-8000-000000000004";

function md(key: string, label: string, id: string, children: VocabSourceNode[] = []): VocabSourceNode {
  return { key, raw: `${label}\nid:: ${id}`, format: "md", children };
}

const index = () =>
  buildVocabIndex(
    parseVocabulary([
      md("food", "Food", FOOD, [md("dining", "Dining Out", DINING, [md("restaurants", "Restaurants", RESTAURANTS)])]),
    ]),
  );

describe("refPickerOptions", () => {
  it("projects the index's ranked matches into picker rows", () => {
    expect(refPickerOptions(index(), "din")).toEqual([
      { id: DINING, label: "Dining Out", path: "Food › Dining Out" },
      { id: RESTAURANTS, label: "Restaurants", path: "Food › Dining Out › Restaurants" },
    ]);
  });

  it("browses the vocabulary from the top for an empty query", () => {
    expect(refPickerOptions(index(), "").map((o) => o.label)).toEqual(["Food", "Dining Out", "Restaurants"]);
  });

  it("returns nothing when the query matches no node", () => {
    expect(refPickerOptions(index(), "zzz")).toEqual([]);
  });

  it("honours the cap", () => {
    expect(refPickerOptions(index(), "", 2)).toHaveLength(2);
    expect(refPickerOptions(index(), "", 0)).toEqual([]);
    expect(REF_PICKER_LIMIT).toBe(50);
  });
});

describe("stepOption", () => {
  it("wraps in both directions", () => {
    expect(stepOption(0, 1, 3)).toBe(1);
    expect(stepOption(2, 1, 3)).toBe(0);
    expect(stepOption(0, -1, 3)).toBe(2);
  });

  it("stays at 0 for an empty list", () => {
    expect(stepOption(0, 1, 0)).toBe(0);
    expect(stepOption(4, -1, 0)).toBe(0);
  });
});

import { describe, expect, it } from "vitest";
import { parseVocabulary, vocabularyLabel, type VocabSourceNode } from "./parser";

const FOOD = "6650b2a1-0000-4000-8000-000000000001";
const GROCERIES = "6650b2a2-0000-4000-8000-000000000002";
const DINING = "6650b2a3-0000-4000-8000-000000000003";
const RESTAURANTS = "6650b2a4-0000-4000-8000-000000000004";
const FAST_FOOD = "6650b2a5-0000-4000-8000-000000000005";
const FUEL = "6650b2b3-0000-4000-8000-000000000003";

function src(key: string, raw: string, children: VocabSourceNode[] = [], format: "md" | "org" = "md"): VocabSourceNode {
  return { key, raw, format, children };
}

/** A markdown vocabulary node: `<label>` + `id:: <id>`. */
function md(key: string, label: string, id: string, children: VocabSourceNode[] = []): VocabSourceNode {
  return src(key, `${label}\nid:: ${id}`, children);
}

describe("parseVocabulary", () => {
  it("returns no nodes for an empty tree", () => {
    expect(parseVocabulary([])).toEqual([]);
  });

  it("reads the id, label, ancestor chain, and children from a nested tree", () => {
    const tree = parseVocabulary([
      md("s-food", "Food", FOOD, [
        md("s-groceries", "Groceries", GROCERIES),
        md("s-dining", "Dining Out", DINING, [
          md("s-restaurants", "Restaurants", RESTAURANTS),
          md("s-fast", "Fast Food", FAST_FOOD),
        ]),
      ]),
    ]);

    expect(tree).toHaveLength(1);
    const food = tree[0];
    expect(food.id).toBe(FOOD);
    expect(food.label).toBe("Food");
    expect(food.ancestors).toEqual([]);
    expect(food.children.map((n) => n.label)).toEqual(["Groceries", "Dining Out"]);

    const dining = food.children[1];
    const restaurants = dining.children[0];
    expect(restaurants.id).toBe(RESTAURANTS);
    expect(restaurants.ancestors.map((n) => n.id)).toEqual([FOOD, DINING]);
  });

  it("treats a block without an id:: as transparent, attaching its children to the nearest node", () => {
    // A heading the user never gave an id:: cannot be referenced, so it is not a
    // node — but the id-bearing Fuel block underneath still becomes the root.
    const tree = parseVocabulary([
      src("s-heading", "Grouping heading", [md("s-fuel", "Fuel", FUEL)]),
    ]);
    expect(tree).toHaveLength(1);
    expect(tree[0].id).toBe(FUEL);
    expect(tree[0].ancestors).toEqual([]);
  });

  it("keeps transparency below a node: a childless grouping still nests", () => {
    const tree = parseVocabulary([
      md("s-food", "Food", FOOD, [
        src("s-grouping", "Grouping (no id)", [md("s-groceries", "Groceries", GROCERIES)]),
      ]),
    ]);
    expect(tree[0].children).toHaveLength(1);
    expect(tree[0].children[0].id).toBe(GROCERIES);
    expect(tree[0].children[0].ancestors.map((n) => n.id)).toEqual([FOOD]);
  });

  it("reads the authored id from an org :PROPERTIES: drawer", () => {
    const tree = parseVocabulary([
      src("s-electricity", "Electricity\n:PROPERTIES:\n:id: org-electricity\n:END:", [], "org"),
    ]);
    expect(tree).toHaveLength(1);
    expect(tree[0].id).toBe("org-electricity");
    expect(tree[0].label).toBe("Electricity");
  });

  it("captures the node's own properties in source order", () => {
    const tree = parseVocabulary([src("s-dining", `Dining Out\nid:: ${DINING}\ntax_pct:: 50`)]);
    expect(tree[0].properties).toContainEqual(["tax_pct", "50"]);
  });

  it("keeps duplicate ids as separate nodes (the index de-dupes)", () => {
    const tree = parseVocabulary([md("a", "A", "dup"), md("b", "B", "dup")]);
    expect(tree).toHaveLength(2);
    expect(tree.map((n) => n.id)).toEqual(["dup", "dup"]);
  });

  it("accepts a non-UUID id:: value", () => {
    expect(parseVocabulary([md("a", "Foo", "66aa")])[0].id).toBe("66aa");
  });

  it("has an empty label when the block carries no title text", () => {
    expect(parseVocabulary([src("a", "id:: some-id")])[0].label).toBe("");
  });
});

describe("vocabularyLabel", () => {
  it("is the title text without the task marker or priority", () => {
    expect(vocabularyLabel("TODO Buy milk\nid:: 66aa", "md")).toBe("Buy milk");
    expect(vocabularyLabel("TODO [#A] Buy milk\nid:: 66aa", "md")).not.toContain("TODO");
    expect(vocabularyLabel("TODO [#A] Buy milk\nid:: 66aa", "md")).toContain("Buy milk");
  });

  it("reads a heading's text", () => {
    expect(vocabularyLabel("## Transport\nid:: 66aa", "md")).toBe("Transport");
  });

  it("is empty when there is no inline line", () => {
    expect(vocabularyLabel("id:: 66aa", "md")).toBe("");
  });
});

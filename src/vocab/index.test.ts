import { describe, expect, it } from "vitest";
import { buildVocabIndex, displayPath, referenceBands, PATH_SEPARATOR, UNNAMED_NODE } from "./index";
import { parseVocabulary, type VocabSourceNode } from "./parser";

const FOOD = "6650b2a1-0000-4000-8000-000000000001";
const GROCERIES = "6650b2a2-0000-4000-8000-000000000002";
const DINING = "6650b2a3-0000-4000-8000-000000000003";
const RESTAURANTS = "6650b2a4-0000-4000-8000-000000000004";
const FAST_FOOD = "6650b2a5-0000-4000-8000-000000000005";

function src(key: string, raw: string, children: VocabSourceNode[] = []): VocabSourceNode {
  return { key, raw, format: "md", children };
}
function md(key: string, label: string, id: string, children: VocabSourceNode[] = [], extra = ""): VocabSourceNode {
  return src(key, `${label}\nid:: ${id}${extra ? `\n${extra}` : ""}`, children);
}

/** The Food › Dining Out › {Restaurants, Fast Food} vocabulary (§11.1). */
const FOOD_TREE: VocabSourceNode[] = [
  md("s-food", "Food", FOOD, [
    md("s-groceries", "Groceries", GROCERIES),
    md("s-dining", "Dining Out", DINING, [
      md("s-restaurants", "Restaurants", RESTAURANTS),
      md("s-fast-food", "Fast Food", FAST_FOOD),
    ]),
  ]),
];
const index = () => buildVocabIndex(parseVocabulary(FOOD_TREE));
const path = (...segments: string[]) => segments.join(` ${PATH_SEPARATOR} `);

// §5.20: a `#Test` node holds its own bands; `#ReferenceRange` CHILDREN override them for
// a sex or age. (A vocabulary node needs an `id::` — the parser drops one that has none.)
const CHOL = "6650b2b1-0000-4000-8000-000000000011";
const VARIANT_F = "6650b2b2-0000-4000-8000-000000000012";
const VARIANT_M = "6650b2b3-0000-4000-8000-000000000013";
const VARIANT_CHILD = "6650b2b4-0000-4000-8000-000000000014";
const CHOLESTEROL: VocabSourceNode[] = [
  src("s-chol", [
    "Cholesterol, total #Test",
    `id:: ${CHOL}`,
    "category:: Lipid",
    "normal_low:: 0",
    "normal_high:: 200",
    "optimal_high:: 180",
    "critical_high:: 300",
  ].join("\n"), [
    md("s-range-f", "Female #ReferenceRange", VARIANT_F, [], "sex:: F\nnormal_high:: 200\noptimal_high:: 180"),
    md("s-range-m", "Male #ReferenceRange", VARIANT_M, [], "sex:: M\nnormal_high:: 205"),
    md("s-range-child", "Child #ReferenceRange", VARIANT_CHILD, [], "age_max:: 19\nnormal_high:: 170"),
  ]),
];
const cholesterol = () => buildVocabIndex(parseVocabulary(CHOLESTEROL)).get(CHOL)!;

describe("referenceBands — #ReferenceRange variants by sex and age (phase 2.10, §5.20)", () => {
  it("uses the test's own bands when no variant matches", () => {
    const { bands, variant } = referenceBands(cholesterol(), { sex: null, age: 40 });
    expect(variant).toBeNull();
    expect(bands.get("normal_high")).toBe("200");
    expect(bands.get("critical_high")).toBe("300");
  });

  it("applies the variant matching the subject's sex, overriding only what it declares", () => {
    const { bands, variant } = referenceBands(cholesterol(), { sex: "M", age: 40 });
    expect(variant?.id).toBe(VARIANT_M);
    expect(bands.get("normal_high")).toBe("205");
    // The variant names no other band, so the test's own values stand.
    expect(bands.get("optimal_high")).toBe("180");
  });

  it("accepts a spelled-out sex against a one-letter declaration", () => {
    expect(referenceBands(cholesterol(), { sex: "female", age: 40 }).variant?.id).toBe(VARIANT_F);
  });

  it("lets the AGE band beat the sex band for a child", () => {
    // A 15-year-old female matches both; the paediatric range must win.
    const { bands, variant } = referenceBands(cholesterol(), { sex: "F", age: 15 });
    expect(variant?.id).toBe(VARIANT_CHILD);
    expect(bands.get("normal_high")).toBe("170");
  });

  it("cannot decide an age band without an age, so it refuses it", () => {
    const { bands, variant } = referenceBands(cholesterol(), { sex: "F" });
    expect(variant?.id).toBe(VARIANT_F); // the age variant needs an age it does not have
    expect(bands.get("normal_high")).toBe("200");
  });

  it("never invents a band nobody declares", () => {
    const bare = src("s-bare", `Cholesterol #Test\nid:: ${CHOL}`, [
      md("s-range", "Everyone #ReferenceRange", VARIANT_F, [], "critical_low:: 50"),
    ]);
    const { bands } = referenceBands(buildVocabIndex(parseVocabulary([bare])).get(CHOL)!, {});
    expect(bands.get("critical_low")).toBe("50");
    expect(bands.has("normal_high")).toBe(false); // absent, never a guessed normal
  });
});

describe("buildVocabIndex", () => {
  it("resolves a node's label and display path", () => {
    const vocab = index();
    expect(vocab.label(RESTAURANTS)).toBe("Restaurants");
    expect(vocab.path(RESTAURANTS)).toBe(path("Food", "Dining Out", "Restaurants"));
    expect(vocab.path(FOOD)).toBe("Food");
  });

  it("returns null / undefined for an unknown id", () => {
    const vocab = index();
    expect(vocab.path("nope")).toBeNull();
    expect(vocab.label("nope")).toBeNull();
    expect(vocab.get("nope")).toBeUndefined();
  });

  it("renders a node with no title text as the unnamed placeholder", () => {
    const vocab = buildVocabIndex(parseVocabulary([src("a", "id:: bare")]));
    expect(vocab.path("bare")).toBe(UNNAMED_NODE);
  });

  it("de-dupes a repeated id, first occurrence wins", () => {
    const vocab = buildVocabIndex(parseVocabulary([md("a", "A", "dup"), md("b", "B", "dup")]));
    expect(vocab.nodes()).toHaveLength(2);
    expect(vocab.get("dup")?.label).toBe("A");
  });

  it("lists every node in document order", () => {
    expect(index().nodes().map((n) => n.label)).toEqual(
      ["Food", "Groceries", "Dining Out", "Restaurants", "Fast Food"],
    );
  });
});

describe("VocabIndex.search", () => {
  it("matches a label at any level and ranks deeper path-only matches last", () => {
    expect(index().search("din").map((m) => m.path)).toEqual([
      path("Food", "Dining Out"),
      path("Food", "Dining Out", "Restaurants"),
      path("Food", "Dining Out", "Fast Food"),
    ]);
  });

  it("prefers a label prefix over a label substring", () => {
    expect(index().search("res").map((m) => m.node.id)).toEqual([RESTAURANTS]);
  });

  it("returns nothing for a query that matches no node", () => {
    expect(index().search("zzz")).toEqual([]);
  });

  it("returns the first nodes in document order for an empty query", () => {
    expect(index().search("", 2).map((m) => m.node.label)).toEqual(["Food", "Groceries"]);
  });

  it("honours the limit, including zero", () => {
    expect(index().search("")).toHaveLength(5);
    expect(index().search("", 0)).toEqual([]);
  });
});

describe("displayPath", () => {
  it("joins the ancestor chain and the node itself", () => {
    const vocab = index();
    expect(displayPath(vocab.get(FAST_FOOD)!)).toBe(path("Food", "Dining Out", "Fast Food"));
  });
});

// The store-backed `vocabularyFromPage` adapter is tested in ./live.test.ts.

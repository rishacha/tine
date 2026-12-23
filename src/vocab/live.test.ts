// Live-document tests for the vocabulary adapter (`./live`).
//
// The store is keyed by a block's id, so these fixtures key `byId` by the authored
// id — the shape a block has when it is loaded from disk (the backend ships the
// authored id as the DTO id). Seeding style follows editingBoundary.regression.test.ts.
import { beforeEach, describe, expect, it } from "vitest";
import { vocabRefResolver, vocabularyFromPage } from "./live";
import { PATH_SEPARATOR } from "./index";
import { resetStore } from "../document";
import { setDoc } from "../document/model";
import type { FeedPage, Node } from "../document/model";

const FOOD = "6650b2a1-0000-4000-8000-000000000001";
const DINING = "6650b2a3-0000-4000-8000-000000000003";
const RESTAURANTS = "6650b2a4-0000-4000-8000-000000000004";

const path = (...segments: string[]) => segments.join(` ${PATH_SEPARATOR} `);

function page(name: string, roots: string[], format: "md" | "org" = "md"): FeedPage {
  return { name, kind: "page", title: name, preBlock: null, roots, format, readOnly: false, guide: false };
}
function node(id: string, raw: string, pageName: string, parent: string | null = null, children: string[] = []): Node {
  return { id, raw, page: pageName, parent, children, collapsed: false };
}

beforeEach(() => resetStore());

describe("vocabularyFromPage", () => {
  it("reads the live page tree through the document index", () => {
    setDoc({
      byId: {
        [FOOD]: node(FOOD, `Food\nid:: ${FOOD}`, "Categories", null, [DINING]),
        [DINING]: node(DINING, `Dining Out\nid:: ${DINING}`, "Categories", FOOD, [RESTAURANTS]),
        [RESTAURANTS]: node(RESTAURANTS, `Restaurants\nid:: ${RESTAURANTS}`, "Categories", DINING),
      },
      pages: [page("Categories", [FOOD])],
      feed: ["Categories"],
      loaded: true,
    });

    const vocab = vocabularyFromPage("Categories");
    expect(vocab.path(RESTAURANTS)).toBe(path("Food", "Dining Out", "Restaurants"));
    expect(vocab.search("din").map((m) => m.node.id)).toEqual([DINING, RESTAURANTS]);
  });

  it("yields an empty index for a page that is not loaded", () => {
    expect(vocabularyFromPage("No such page").nodes()).toEqual([]);
  });
});

// A `documentPathOf` describe block lived here; it went with the helper (see
// ./live.ts) — it asserted store-key resolution, which is wrong off the mock backend.


describe("vocabRefResolver (ADR 0086)", () => {
  const seedVocab = () =>
    setDoc({
      byId: {
        [FOOD]: node(FOOD, `Food\nid:: ${FOOD}`, "Categories", null, [DINING]),
        [DINING]: node(DINING, `Dining Out\nid:: ${DINING}`, "Categories", FOOD),
      },
      pages: [page("Categories", [FOOD])],
      feed: ["Categories"],
      loaded: true,
    });

  it("resolves a path, and reports absence once the vocabulary is loaded", () => {
    seedVocab();
    const resolve = vocabRefResolver("Categories");
    expect(resolve).not.toBeNull();
    expect(resolve!(DINING)).toEqual({ kind: "resolved", path: "Food › Dining Out" });
    expect(resolve!("99999999-9999-4999-8999-999999999999")).toEqual({ kind: "missing" });
  });

  it("answers null when no vocabulary is configured", () => {
    expect(vocabRefResolver(null)).toBeNull();
    expect(vocabRefResolver("")).toBeNull();
  });

  it("answers null when the vocabulary page is not loaded (never a false ⚠)", () => {
    seedVocab();
    expect(vocabRefResolver("Not loaded")).toBeNull();
  });
});

// A block's own `tags::` values render as CHIPS on the text's line (ADR 0095, OG's `block-tags`) —
// the same chip an inline `#tag` renders as, colour and click included — instead of a
// `tags: A, B` property row. An inline `#tag` stays in the text (no second chip for it), and a
// value that names no tag (`tags:: "a, b"` is literal) keeps its ordinary row so nothing a person
// wrote stops being visible.
import { afterEach, beforeAll, expect, it } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { resetStore } from "../document";
import { setDoc } from "../document/model";
import { tagColor } from "../tagColors";
import { Block } from "./Block";

beforeAll(() => initParser());
afterEach(() => {
  resetStore();
  document.body.innerHTML = "";
});

/** One block (`b`) on a page, plus the `Restaurants` tag page that gives it a colour. */
function load(raw: string): void {
  setDoc({
    byId: { b: { id: "b", raw, page: "P", parent: null, children: [], collapsed: false } },
    pages: [
      { name: "P", kind: "page", title: "P", preBlock: null, roots: ["b"], format: "md", readOnly: false, guide: false },
      { name: "Restaurants", kind: "page", title: "Restaurants", preBlock: "color:: red", roots: [], format: "md", readOnly: false, guide: false },
    ],
    feed: ["P"],
    loaded: true,
  });
}

function mount(): { root: HTMLDivElement; dispose: () => void } {
  const root = document.createElement("div");
  document.body.append(root);
  return { root, dispose: render(() => <Block id="b" />, root) };
}

/** The chips the block's own `tags::` property renders (never the inline `#tag` in the text). */
const chips = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(".block-tags .tag")];

it("renders a block's own `tags::` values as chips on the line, and no `tags` row", () => {
  load("Lunch\ntags:: Restaurants, [[Work Meals]]");
  const { root, dispose } = mount();
  try {
    expect(root.querySelector(".block-content")?.textContent).toContain("Lunch");
    // The chip IS the inline tag's chip, `#name` included — the file holds `tags:: Restaurants`, and
    // the outline shows the tag the way it shows every tag.
    expect(chips(root).map((chip) => chip.textContent)).toEqual(["#Restaurants", "#Work Meals"]);
    // It wears the tag's colour from its page (`color:: red`), exactly as the inline tag does —
    // the same ONE reader (`tagColors.ts`) every tag surface uses.
    expect(chips(root)[0].style.getPropertyValue("--tine-tag-color")).toBe(tagColor("Restaurants")!);
    // And the property does not ALSO print as a row.
    expect(root.querySelector(".block-properties")).toBeNull();
  } finally {
    dispose();
  }
});

it("leaves an inline `#tag` in the text, with no second chip for it", () => {
  load("Read #Restaurants");
  const { root, dispose } = mount();
  try {
    expect(root.querySelector(".block-content .tag")?.textContent).toBe("#Restaurants");
    expect(chips(root)).toEqual([]);
    expect(root.querySelector(".block-tags")).toBeNull();
  } finally {
    dispose();
  }
});

it("keeps the row for a value that names no tag — a quoted `tags::` is literal", () => {
  load('Lunch\ntags:: "a, b"');
  const { root, dispose } = mount();
  try {
    expect(chips(root)).toEqual([]);
    expect(root.querySelector(".block-properties")?.textContent).toContain("a, b");
  } finally {
    dispose();
  }
});

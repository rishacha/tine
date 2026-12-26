// The tags editor the block's property panel opens (ADR 0087). The panel's Tags row is
// chips plus the ONE control that opens this editor, so what the inline editor gives a
// `#tag` must be what this gives too:
//
//   * suggestions as you type, from the graph's TAGS (never every page),
//   * a Create row for a name the graph does not use yet — the inline dropdown's own row,
//     wording included, because typing a brand-new tag must never require a page first,
//   * Enter AND Tab take the highlighted row (Tab closes nothing: it is not an Escape),
//   * a press outside or Escape leaves the editor,
//   * and every accepted tag lands in the BLOCK's own `tags::` property — the panel's rows are
//     all properties, so a tag added here is one too, and the person's prose keeps its words:
//     NO `#tag` appears in the block's text (that spelling belongs to the inline `#` dropdown,
//     which writes where the person typed), and a removed one leaves the property.
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { blockProperty, resetStore } from "../document";
import { doc, setDoc } from "../document/model";
import { Block } from "./Block";
import { clearTransientLayersForTest } from "../transientLayers";
import { endEdit, startEditing } from "../editorController";
import { editorIn } from "../tests/editorDriver";

beforeAll(() => initParser());
afterEach(() => {
  resetStore();
  document.body.innerHTML = "";
});

const page = "LifeOS Demo";
const node = (id: string, raw: string, children: string[] = []) =>
  ({ id, raw, page, parent: null, children, collapsed: false });

/** The graph the report came from: `Hello #test` on a loaded page, the `test` tag page
 *  (coloured), `Receipt` — a tag page that DECLARES a schema and that no block carries yet
 *  (the page the report's own "Create #test" came from: a tag you set up before using it) —
 *  and a plain block to tag from the panel. `LifeOS Demo` is an ordinary page and must never
 *  be offered as a tag. */
function loadGraph(): void {
  setDoc({
    byId: {
      hello: node("hello", "Hello #test"),
      plan: node("plan", "Plan"),
      lunch: node("lunch", "Lunch\ntags:: restaurants, [[Work Meals]]"),
    },
    pages: [
      { name: page, kind: "page", title: page, preBlock: null, roots: ["hello", "plan", "lunch"], format: "md", readOnly: false, guide: false },
      { name: "test", kind: "page", title: "test", preBlock: "color:: red", roots: [], format: "md", readOnly: false, guide: false },
      { name: "Receipt", kind: "page", title: "Receipt", preBlock: "tine.fields:: amount=number", roots: [], format: "md", readOnly: false, guide: false },
    ],
    feed: [page],
    loaded: true,
  });
}

/** The block's `tags::` items as the file spells them (`A`, `[[A B]]`). */
const propertyItems = (id: string) =>
  (blockProperty(id, "tags") ?? "").split(",").map((each) => each.trim()).filter(Boolean);

const tagsEditor = () => document.body.querySelector<HTMLElement>(".tags-editor");
const tagInput = () => document.body.querySelector<HTMLInputElement>(".tags-editor-input")!;
const tagRows = () =>
  [...document.body.querySelectorAll(".tags-editor-row:not(.tags-editor-create)")].map((el) => el.textContent ?? "");
const createRow = () => document.body.querySelector<HTMLElement>(".tags-editor-create")?.textContent ?? null;
const chips = () => [...document.body.querySelectorAll(".block-properties-tag-chips .tags-editor-chip-text")].map((el) => el.textContent);

const hover = (root: HTMLElement) =>
  root.querySelector(".block-content-wrapper")!.dispatchEvent(new MouseEvent("mouseenter"));
const toggle = (root: HTMLElement) => root.querySelector<HTMLButtonElement>(".block-properties-toggle")!;

/** Mount a block, open its panel, and open the tags editor from the panel's own control. */
async function openPanelTags(id = "plan"): Promise<{ root: HTMLDivElement; dispose: () => void }> {
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <Block id={id} />, root);
  hover(root);
  toggle(root).click();
  await Promise.resolve();
  document.body.querySelector<HTMLButtonElement>(".block-properties-tags-add")!.click();
  await Promise.resolve();
  expect(tagsEditor()).not.toBeNull();
  return { root, dispose };
}

function type(value: string): void {
  const input = tagInput();
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

const press = (key: string): void => {
  tagInput().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
};

it("suggests the graph's tags while typing — the panel is not a dumber input than the editor", async () => {
  loadGraph();
  const { dispose } = await openPanelTags();
  try {
    // An empty query already offers what the graph uses; typing narrows it.
    expect(tagRows()).toContain("test");
    expect(tagRows()).not.toContain(page);
    type("#te");
    await Promise.resolve();
    expect(tagRows()).toEqual(["test"]);
    type("#test");
    await Promise.resolve();
    expect(tagRows()).toEqual(["test"]);
  } finally {
    dispose();
    clearTransientLayersForTest();
  }
});

it("offers the inline editor's Create row for a name the graph does not use yet", async () => {
  loadGraph();
  const { dispose } = await openPanelTags();
  try {
    type("fresh");
    await Promise.resolve();
    expect(createRow()).toBe("Create #fresh");
    // Taking the Create row adds exactly that tag — no page is required first.
    press("Enter");
    await Promise.resolve();
    expect(propertyItems("plan")).toEqual(["fresh"]);
    expect(doc.byId.plan.raw).not.toContain("#fresh");
  } finally {
    dispose();
    clearTransientLayersForTest();
  }
});

it("suggests a tag page that declares itself — before any block carries it", async () => {
  loadGraph();
  const { dispose } = await openPanelTags();
  try {
    // `Receipt` is a tag page nothing carries yet. It declares a schema, which IS the answer
    // Page.tsx renders the page from (`tine.fields::`, ADR 0087), so it is a tag from the moment
    // it exists — the case the report hit: a tag page set up before its first record was offered
    // as "Create #test", i.e. as if the tag did not exist.
    expect(tagRows()).toContain("Receipt");
    type("Receipt");
    await Promise.resolve();
    expect(tagRows()).toEqual(["Receipt"]);
    expect(createRow()).toBeNull();
  } finally {
    dispose();
    clearTransientLayersForTest();
  }
});

it("never offers to Create a tag the block already carries", async () => {
  loadGraph();
  const { dispose } = await openPanelTags("hello");
  try {
    // The chip above IS `test`: asking the person to create it again was the report.
    expect(chips()).toEqual(["test"]);
    type("#test");
    await Promise.resolve();
    expect(createRow()).toBeNull();
    expect(tagRows()).not.toContain("test");
  } finally {
    dispose();
    clearTransientLayersForTest();
  }
});

it("takes the highlighted suggestion on Tab — Tab is not an Escape", async () => {
  loadGraph();
  const { dispose } = await openPanelTags();
  try {
    type("te");
    await Promise.resolve();
    press("Tab");
    await Promise.resolve();
    // Tab accepted the tag and left the editor open for the next one (the box stays open
    // to keep adding, which is the point of a tag row).
    expect(propertyItems("plan")).toEqual(["test"]);
    expect(chips()).toEqual(["test"]);
    expect(tagsEditor()).not.toBeNull();
  } finally {
    dispose();
    clearTransientLayersForTest();
  }
});

it("keeps `#tag` out of the block's text — the tag is the block's own `tags::` property", async () => {
  loadGraph();
  const { dispose } = await openPanelTags();
  try {
    type("#test");
    await Promise.resolve();
    press("Enter");
    await Promise.resolve();
    // The panel's rows are all properties, so a tag accepted here is one too: the person's
    // sentence keeps the words they wrote, and the tag reads everywhere tags read (the chips
    // below, the sheet's tag column, the tag page) because `tags::` IS a tag spelling.
    expect(doc.byId.plan.raw).toBe("Plan\ntags:: test");
    expect(doc.byId.plan.raw).not.toContain("#tag");
    expect(propertyItems("plan")).toEqual(["test"]);
    expect(chips()).toEqual(["test"]);
  } finally {
    dispose();
    clearTransientLayersForTest();
  }
});

it("adds the tag while that block is being edited, without touching the sentence", async () => {
  loadGraph();
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <Block id="plan" />, root);
  try {
    // The person is typing in the block and opens the panel's tags editor on the same
    // block: the two writers must not fight — the tag has to reach the store, the panel's
    // chips and the sheet, and the text they are looking at must keep its own words.
    startEditing("plan", "Plan".length);
    const textarea = editorIn(root);
    textarea.focus();
    hover(root);
    toggle(root).click();
    await Promise.resolve();
    document.body.querySelector<HTMLButtonElement>(".block-properties-tags-add")!.click();
    await Promise.resolve();
    type("test");
    await Promise.resolve();
    press("Enter");
    await Promise.resolve();
    expect(propertyItems("plan")).toEqual(["test"]);
    expect(chips()).toEqual(["test"]);
    // Whatever the buffer shows of the property, it never gains a `#tag` mid-sentence.
    expect(textarea.value()).not.toContain("#test");
  } finally {
    dispose();
    endEdit("page-navigation");
    clearTransientLayersForTest();
  }
});

it("removes an INLINE `#tag` from the text, and adding it back makes it the property", async () => {
  loadGraph();
  const { dispose } = await openPanelTags("hello");
  try {
    // `hello` is `Hello #test` — the tag is in its TEXT (the spelling every block used before
    // ADR 0094, and the one a person types). The panel's chip knows it (the block's tags are
    // both spellings), and its × is the guarded gesture that takes it out of the sentence.
    expect(chips()).toEqual(["test"]);
    const remove = document.body.querySelector<HTMLElement>(".tags-editor-chip-remove")!;
    remove.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    await Promise.resolve();
    expect(doc.byId.hello.raw).toBe("Hello");
    expect(chips()).toEqual([]);
    // Adding the tag back through the panel writes the PROPERTY spelling (ADR 0094): the
    // sentence is the person's, the tag is the block's.
    type("test");
    await Promise.resolve();
    press("Enter");
    await Promise.resolve();
    expect(doc.byId.hello.raw).toBe("Hello\ntags:: test");
    expect(chips()).toEqual(["test"]);
  } finally {
    dispose();
    clearTransientLayersForTest();
  }
});

it("drops only the removed `tags::` item, keeping every other item's own spelling", async () => {
  loadGraph();
  const { dispose } = await openPanelTags("lunch");
  try {
    // A multi-word tag is bracketed in the property (`[[Work Meals]]`). Removing a DIFFERENT
    // item must not rewrite it into `Work Meals`, which would read as two tags.
    expect(chips()).toEqual(["restaurants", "Work Meals"]);
    const removes = document.body.querySelectorAll<HTMLElement>(".tags-editor-chip-remove");
    removes[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    await Promise.resolve();
    expect(doc.byId.lunch.raw).toBe("Lunch\ntags:: restaurants");
    expect(chips()).toEqual(["restaurants"]);
  } finally {
    dispose();
    clearTransientLayersForTest();
  }
});

it("closes when the press lands outside it, and stays open when it lands inside", async () => {
  loadGraph();
  const { dispose } = await openPanelTags();
  try {
    // A press inside is the person working in it: never dismissed.
    tagsEditor()!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    tagInput().dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    await Promise.resolve();
    expect(tagsEditor()).not.toBeNull();
    // A press anywhere else is "I am done" — the same rule the inline popup follows.
    // (Dismissal unmounts through the portal, so the close settles a tick later.)
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    await vi.waitFor(() => expect(tagsEditor()).toBeNull());
  } finally {
    dispose();
    clearTransientLayersForTest();
  }
});

it("closes on Escape, and the panel's chips are the block's tags", async () => {
  loadGraph();
  const { dispose } = await openPanelTags("hello");
  try {
    expect(chips()).toEqual(["test"]);
    press("Escape");
    await Promise.resolve();
    expect(tagsEditor()).toBeNull();
  } finally {
    dispose();
    clearTransientLayersForTest();
  }
});

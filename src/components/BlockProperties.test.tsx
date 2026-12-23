// The block's own property panel: the properties a view-owning block keeps for
// itself (`tine.view`, the schema, the vocabulary). Two things matter here — it is
// closed at rest, so the block's rendered presentation is byte-identical to before
// (SheetGrid/QueryMacroSource pin `tine.view` as never rendered), and open it is a
// real editor: the view is a dropdown and the rest are editable rows.
//
// ADR 0087/0088: the class declares a field's TYPE, so the panel SHOWS it and gives the
// value that type's control — a timestamp is a chip that links to its day (clicking goes
// there), with a calendar-and-clock editor beside it.
import { afterEach, beforeAll, expect, it } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { blockProperty, resetStore } from "../document";
import { doc, setDoc } from "../document/model";
import { BLOCK_COLOR_SWATCH } from "../blockColors";
import { Block } from "./Block";
import { DatePicker } from "./DatePicker";
import { fieldTypeLabel } from "../sheet/config";
import { render as renderText } from "../i18n";
import { closeDatePicker } from "../ui";
import { clearTransientLayersForTest } from "../transientLayers";
import { startEditing, endEdit } from "../editorController";

beforeAll(() => initParser());
afterEach(() => {
  resetStore();
  document.body.innerHTML = "";
});

const page = "LifeOS Demo";
const node = (id: string, raw: string, children: string[] = []) =>
  ({ id, raw, page, parent: null, children, collapsed: false });

/** A record whose class declares a timestamp: the panel must show the type and give the
 *  value a typed control. */
function loadTyped(): void {
  setDoc({
    byId: { ticket: node("ticket", "Train ticket #Expense\nat:: 2026-12-15 07:40:05\namount:: 24") },
    pages: [
      { name: page, kind: "page", title: page, preBlock: null, roots: [], format: "md", readOnly: false, guide: false },
      { name: "Expense", kind: "page", title: "Expense", preBlock: "tine.fields:: at=datetime;amount=number", roots: [], format: "md", readOnly: false, guide: false },
    ],
    feed: [page],
    loaded: true,
  });
}

it("shows a declared type, and gives a time value its calendar-and-clock control", async () => {
  loadTyped();
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <><Block id="ticket" /><DatePicker /></>, root);
  try {
    startEditing("ticket", 0);
    await Promise.resolve();
    const row = [...panel()!.querySelectorAll<HTMLElement>(".block-properties-row")]
      .find((el) => el.querySelector(".block-properties-key")?.textContent?.includes("at"))!;
    expect(row.querySelector(".block-properties-type")?.textContent).toBe(renderText(fieldTypeLabel("datetime")));
    // The value is a page REFERENCE to its day (a linked reference), and the pencil opens
    // the typed editor beside it.
    const chip = row.querySelector<HTMLElement>(".block-properties-time-value")!;
    expect(chip.querySelector("a.page-ref")?.textContent).toBe("2026-12-15 07:40:05");
    row.querySelector<HTMLButtonElement>(".block-properties-edit-time")!.click();
    await Promise.resolve();
    const picker = document.body.querySelector(".date-picker")!;
    expect(picker).not.toBeNull();
    expect(picker.querySelector<HTMLInputElement>(".dp-time-input")?.value).toBe("07:40:05");
  } finally {
    dispose();
    endEdit("page-navigation");
    closeDatePicker();
    clearTransientLayersForTest();
    document.body.innerHTML = "";
  }
});

function load(): void {
  setDoc({
    byId: {
      expenses: node("expenses", "Expenses\ntine.view:: table\ntine.fields:: amount=number;tags\ntine.vocabulary:: LifeOS Demo", ["lunch"]),
      lunch: node("lunch", "Lunch\namount:: 12.50\ntags:: restaurants, work"),
    },
    pages: [{ name: page, kind: "page", title: page, preBlock: null, roots: ["expenses"], format: "md", readOnly: false, guide: false }],
    feed: [page],
    loaded: true,
  });
}

function mountBlock(id = "expenses") {
  const root = document.createElement("div");
  document.body.append(root);
  return { root, dispose: render(() => <Block id={id} />, root) };
}

/** A block with a property but no view at all — the case that used to lose its
 *  property editor the moment there was no `tine.view`. It also carries an `id::`,
 *  which the panel must NOT offer: a person should never meet the identity here. */
function loadPlain(): void {
  setDoc({
    byId: { note: node("note", "Note\nid:: 1a2b3c4d-0001-4000-8000-000000000001\nstatus:: done") },
    pages: [{ name: page, kind: "page", title: page, preBlock: null, roots: ["note"], format: "md", readOnly: false, guide: false }],
    feed: [page],
    loaded: true,
  });
}

const toggle = (root: HTMLElement) => root.querySelector<HTMLButtonElement>(".block-properties-toggle")!;
/** The trigger is hover-revealed, so a block's rendered text carries no chrome at
 *  rest. Tests must hover the block's line before using it. */
const hover = (root: HTMLElement) =>
  root.querySelector(".block-content-wrapper")!.dispatchEvent(new MouseEvent("mouseenter"));
const panel = () => document.body.querySelector(".block-properties-panel") as HTMLElement | null;
const viewOptions = () => [...document.body.querySelectorAll(".block-properties-select option")].map((el) => el.textContent);
const viewSelect = () => document.body.querySelector<HTMLSelectElement>(".block-properties-select")!;
const rowFor = (key: string) =>
  [...document.body.querySelectorAll(".block-properties-row")].find(
    (el) => el.querySelector(".block-properties-key")?.textContent === key) as HTMLElement | undefined;

it("adds nothing to the rendered block until it is opened", () => {
  load();
  const { root, dispose } = mountBlock();
  try {
    // The pinned presentation: `tine.view` never appears in the block's rendered text,
    // and no trigger chrome sits there either until the block's line is hovered.
    expect(root.textContent).not.toContain("tine.view");
    expect(panel()).toBeNull();
    expect(root.querySelector(".block-properties-toggle")).toBeNull();
    hover(root);
    expect(toggle(root)).not.toBeNull();
    expect(panel()).toBeNull();
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

it("shows the block's properties as controls: tine.view as a dropdown", async () => {
  load();
  const { root, dispose } = mountBlock();
  try {
    hover(root);
    toggle(root).click();
    await Promise.resolve();
    const keys = [...panel()!.querySelectorAll(".block-properties-key")].map((el) => el.textContent);
    // The tags row leads the panel (ADR 0087): a block's tags are what it IS, and
    // they are chips here rather than the raw `tags::` line.
    expect(keys).toEqual(["Tags", "tine.view", "tine.fields", "tine.vocabulary"]);
    // The view is a real dropdown, showing the current choice.
    expect(viewOptions()).toEqual(["Table", "Grid", "Board"]);
    expect(viewSelect().value).toBe("table");
    // The schema and the vocabulary are editable rows, seeded with their values.
    const inputs = [...panel()!.querySelectorAll<HTMLInputElement>(".block-properties-input")];
    expect(inputs.map((el) => el.value)).toEqual(["amount=number;tags", "LifeOS Demo"]);
    // Choosing a view from the dropdown writes the property and the board's axis.
    viewSelect().value = "board";
    viewSelect().dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
    expect((blockProperty("expenses", "tine.view") ?? "").trim()).toBe("board");
    expect((blockProperty("expenses", "tine.group-by") ?? "").trim()).toBe("state");
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

it("removes a property from its row", async () => {
  load();
  const { root, dispose } = mountBlock();
  try {
    hover(root);
    toggle(root).click();
    await Promise.resolve();
    rowFor("tine.vocabulary")!.querySelector<HTMLButtonElement>(".block-properties-remove")!.click();
    await Promise.resolve();
    expect(blockProperty("expenses", "tine.vocabulary")).toBeNull();
    expect(blockProperty("expenses", "tine.view")).not.toBeNull();
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

it("is the property editor for an ordinary block too, not just a view's", async () => {
  // The reported bug: removing `tine.view` took the panel away and handed the
  // properties back to the text buffer — "it still becomes a text based editor".
  // The panel reads the block's own property list, so a block without a view (and a
  // block whose view was just removed) keeps its editor, and the buffer stays body-only.
  loadPlain();
  const { root, dispose } = mountBlock("note");
  try {
    // Nothing at rest: the trigger is revealed by hovering the block's line.
    expect(root.querySelector(".block-properties-toggle")).toBeNull();
    hover(root);
    const button = root.querySelector<HTMLButtonElement>(".block-properties-toggle");
    expect(button).not.toBeNull();
    button!.click();
    await Promise.resolve();
    // `id` is the block's identity, not a setting: the panel offers `status` alone
    // beside the tags row.
    expect([...document.body.querySelectorAll(".block-properties-key")].map((el) => el.textContent)).toEqual(["Tags", "status"]);
    expect(document.body.querySelector(".block-properties-input")).not.toBeNull();

    startEditing("note", 0);
    await Promise.resolve();
    const editor = root.querySelector<HTMLTextAreaElement>(".authored-editor textarea");
    const buffer = editor ? editor.value : (root.querySelector(".authored-editor")?.textContent ?? "");
    expect(buffer).toContain("Note");
    expect(buffer).not.toContain("status");

    rowFor("status")!.querySelector<HTMLButtonElement>(".block-properties-remove")!.click();
    await Promise.resolve();
    expect(blockProperty("note", "status")).toBeNull();
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

it("lets you add a property to a block that has none at all", async () => {
  // "I can add properties to any block": the panel comes with the block's own edit
  // session even when the block carries nothing yet, and its add row creates the first
  // property. No trigger chrome sits on a property-less block at rest.
  setDoc({
    byId: { bare: node("bare", "Just a note") },
    pages: [{ name: page, kind: "page", title: page, preBlock: null, roots: ["bare"], format: "md", readOnly: false, guide: false }],
    feed: [page],
    loaded: true,
  });
  const { root, dispose } = mountBlock("bare");
  try {
    expect(root.querySelector(".block-properties-toggle")).toBeNull();
    startEditing("bare", 0);
    await Promise.resolve();
    expect(panel()).not.toBeNull();
    expect([...document.body.querySelectorAll(".block-properties-key")].map((el) => el.textContent)).toEqual(["Tags"]);
    const [keyInput, valueInput] = [...panel()!.querySelectorAll<HTMLInputElement>(".block-properties-add input")];
    keyInput.value = "status";
    keyInput.dispatchEvent(new Event("input", { bubbles: true }));
    valueInput.value = "done";
    valueInput.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
    panel()!.querySelector<HTMLButtonElement>(".block-properties-add-button")!.click();
    await Promise.resolve();
    expect((blockProperty("bare", "status") ?? "").trim()).toBe("done");
    // The new property shows up as a row, and the buffer still holds the body alone.
    expect([...document.body.querySelectorAll(".block-properties-key")].map((el) => el.textContent)).toEqual(["Tags", "status"]);
    const editor = root.querySelector<HTMLTextAreaElement>(".authored-editor textarea");
    expect((editor ? editor.value : (root.querySelector(".authored-editor")?.textContent ?? "")).trim()).toBe("Just a note");
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

it("stays open when using the panel takes focus out of the block's editor", async () => {
  load();
  const { dispose } = mountBlock();
  try {
    startEditing("expenses", 0);
    await Promise.resolve();
    expect(panel()).not.toBeNull();
    // Leaving the text editor must not unmount the panel under the pointer: it used
    // to vanish here, which is what swallowed the click on its own controls.
    endEdit("select-block");
    await Promise.resolve();
    expect(panel()).not.toBeNull();
    startEditing("expenses", 0);
    await Promise.resolve();
    expect(panel()).not.toBeNull();
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

it("opens the property editor when the block is clicked into, with the keys out of the text buffer", async () => {
  load();
  const { root, dispose } = mountBlock();
  try {
    // Clicking a block edits it. Its `tine.*` configuration is the same set a sheet
    // cell hides (properties.ts), so the buffer shows the body alone and the panel is
    // where those properties are edited as controls.
    startEditing("expenses", 0);
    await Promise.resolve();
    expect(panel()).not.toBeNull();
    expect(viewOptions()).toEqual(["Table", "Grid", "Board"]);
    const buffer = root.querySelector<HTMLTextAreaElement>(".authored-editor textarea");
    const bufferText = buffer ? buffer.value : (root.querySelector(".authored-editor")?.textContent ?? "");
    expect(bufferText).toContain("Expenses");
    expect(bufferText).not.toContain("tine.view");
    expect(bufferText).not.toContain("tine.fields");
    expect(bufferText).not.toContain("tine.vocabulary");
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

/** Blocks carrying tags + a tag page whose `color::` the chips must wear (ADR 0087):
 *  a tag's colour is set on the tag's own page, never in a setting. */
function loadTagged(): void {
  setDoc({
    byId: {
      lunch: node("lunch", "Lunch\ntags:: restaurants, work"),
      note: node("note", "Note #groceries"),
    },
    pages: [
      { name: page, kind: "page", title: page, preBlock: null, roots: ["lunch", "note"], format: "md", readOnly: false, guide: false },
      { name: "restaurants", kind: "page", title: "restaurants", preBlock: "color:: red", roots: [], format: "md", readOnly: false, guide: false },
    ],
    feed: [page],
    loaded: true,
  });
}

it("shows a block's tags as its own coloured chips — never the raw `tags::` line", async () => {
  loadTagged();
  const { root, dispose } = mountBlock("lunch");
  try {
    hover(root);
    toggle(root).click();
    await Promise.resolve();
    // `tags` is not one of the property rows: the chips below are the tags.
    expect([...document.body.querySelectorAll(".block-properties-key")].map((el) => el.textContent)).toEqual(["Tags"]);
    const chips = () => [...document.body.querySelectorAll<HTMLElement>(".block-properties-tag-chips .tags-editor-chip")];
    expect(chips().map((el) => el.textContent)).toEqual(["restaurants", "work"]);
    // The colour comes from the tag's page: `color:: red` is the built-in swatch.
    expect(chips()[0].style.getPropertyValue("--tine-tag-color")).toBe(BLOCK_COLOR_SWATCH.red);
    // A tag whose page declares no colour keeps the theme's: no invented value.
    expect(chips()[1].style.getPropertyValue("--tine-tag-color")).toBe("");
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

it("edits the block's tags from the panel and suggests TAGS, not every page", async () => {
  loadTagged();
  const { root, dispose } = mountBlock("lunch");
  try {
    hover(root);
    toggle(root).click();
    await Promise.resolve();
    document.body.querySelector<HTMLButtonElement>(".block-properties-tags-add")!.click();
    await Promise.resolve();
    expect(document.body.querySelector(".tags-editor")).not.toBeNull();
    // The suggestions are the graph's tags — the ordinary page this graph holds is
    // NOT among them, which is the whole complaint the tags editor fixes.
    const names = () => [...document.body.querySelectorAll(".tags-editor-row")].map((el) => el.textContent);
    expect(names()).toContain("groceries");
    expect(names()).not.toContain(page);
    const input = document.body.querySelector<HTMLInputElement>(".tags-editor-input")!;
    input.value = "dinner";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await Promise.resolve();
    // The write is the one guarded tag write: inline `#dinner` on the block.
    expect(doc.byId.lunch.raw).toContain("#dinner");
    // And the chips follow it — inline tags lead, then the `tags::` values.
    expect([...document.body.querySelectorAll(".block-properties-tag-chips .tags-editor-chip-text")].map((el) => el.textContent))
      .toEqual(["dinner", "restaurants", "work"]);
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

/** A tag page whose schema the panel must OFFER (ADR 0087): the class's columns are
 *  offered for the record, and nothing is written until a value is given. */
function loadTaggedSchema(): void {
  setDoc({
    byId: { bench: node("bench", "Bench press\n#Workout") },
    pages: [
      { name: page, kind: "page", title: page, preBlock: null, roots: ["bench"], format: "md", readOnly: false, guide: false },
      { name: "Workout", kind: "page", title: "Workout", preBlock: "tine.fields:: sets=number;reps=number;weight=number", roots: [], format: "md", readOnly: false, guide: false },
    ],
    feed: [page],
    loaded: true,
  });
}

it("offers the properties the block's tags declare — and writes nothing until told", async () => {
  loadTaggedSchema();
  const { dispose } = mountBlock("bench");
  try {
    startEditing("bench", 0);
    await Promise.resolve();
    const offered = () => [...document.body.querySelectorAll<HTMLButtonElement>(".block-properties-offered-chip")];
    expect(offered().map((el) => el.textContent)).toEqual(["sets #Workout · number", "reps #Workout · number", "weight #Workout · number"]);
    // Offering a field seeds the add row's key: it does not write a property.
    offered()[0].click();
    await Promise.resolve();
    const [keyInput] = [...panel()!.querySelectorAll<HTMLInputElement>(".block-properties-add input")];
    expect(keyInput.value).toBe("sets");
    expect(blockProperty("bench", "sets")).toBeNull();
    // The value is the person's: typing it and confirming writes it, once.
    const valueInput = [...panel()!.querySelectorAll<HTMLInputElement>(".block-properties-add input")][1];
    valueInput.value = "4";
    valueInput.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
    panel()!.querySelector<HTMLButtonElement>(".block-properties-add-button")!.click();
    await Promise.resolve();
    expect((blockProperty("bench", "sets") ?? "").trim()).toBe("4");
    // Once the block carries the key, it is a row, not an offer.
    expect(offered().map((el) => el.textContent)).toEqual(["reps #Workout · number", "weight #Workout · number"]);
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

it("edits a property row and adds a new one", async () => {
  load();
  const { root, dispose } = mountBlock();
  try {
    hover(root);
    toggle(root).click();
    await Promise.resolve();
    const schema = [...panel()!.querySelectorAll<HTMLInputElement>(".block-properties-input")][0];
    schema.value = "amount=number;tags;note=text";
    schema.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
    expect(blockProperty("expenses", "tine.fields")).toContain("note=text");
    // A new property, keyed with the panel's suggestions offered.
    const [keyInput, valueInput] = [...panel()!.querySelectorAll<HTMLInputElement>(".block-properties-add input")];
    keyInput.value = "tine.sample";
    keyInput.dispatchEvent(new Event("input", { bubbles: true }));
    valueInput.value = "3";
    valueInput.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
    panel()!.querySelector<HTMLButtonElement>(".block-properties-add-button")!.click();
    await Promise.resolve();
    expect((blockProperty("expenses", "tine.sample") ?? "").trim()).toBe("3");
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

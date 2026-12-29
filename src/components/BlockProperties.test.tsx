// The block's own property panel: the properties a view-owning block keeps for
// itself (`tine.view`, the schema, the vocabulary). Two things matter here — it is
// closed at rest, so the block's rendered presentation is byte-identical to before
// (SheetGrid/QueryMacroSource pin `tine.view` as never rendered), and open it is a
// real editor: the view is a dropdown and the rest are editable rows.
//
// ADR 0087/0088: the class declares a field's TYPE, so the panel SHOWS it and gives the
// value that type's control — a timestamp is a chip that links to its day (clicking goes
// there), with a calendar-and-clock editor beside it.
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { blockProperty, resetStore } from "../document";
import { doc, setDoc } from "../document/model";
import { BLOCK_COLOR_SWATCH } from "../blockColors";
import { Block } from "./Block";
import { DatePicker } from "./DatePicker";
import { builtinTypeLabel, fieldTypeLabel } from "../sheet/config";
import { fieldLabel } from "../sheet/fields";
import { render as renderText } from "../i18n";
import { closeDatePicker } from "../ui";
import { clearTransientLayersForTest } from "../transientLayers";
import { startEditing, endEdit } from "../editorController";
import { editorIn } from "../tests/editorDriver";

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
    // The panel is opened by ASKING for it — hovering the block's line, then clicking the
    // trigger — never by entering the block.
    hover(root);
    toggle(root).click();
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
    expect(viewOptions()).toEqual(["Table", "Grid", "Board", "Map"]);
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
  // block whose view was just removed) keeps its editor. An ORDINARY block also keeps
  // editing those properties inline: only a view block's `tine.*` config leaves the
  // buffer (see the clicked-into test below).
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
    const buffer = editorIn(root).value();
    expect(buffer).toContain("Note");
    // The panel is an alternative surface here, not a takeover: `status` is not view
    // config, so it stays editable in the buffer too.
    expect(buffer).toContain("status");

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
    hover(root);
    toggle(root).click();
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
    // The new property shows up as a row; it is not view config, so the buffer keeps it
    // inline too (the panel's add row and the text are two views of the same property).
    expect([...document.body.querySelectorAll(".block-properties-key")].map((el) => el.textContent)).toEqual(["Tags", "status"]);
    startEditing("bare", 0);
    await Promise.resolve();
    expect(editorIn(root).value()).toContain("status:: done");
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

it("stays open when using the panel takes focus out of the block's editor", async () => {
  load();
  const { root, dispose } = mountBlock();
  try {
    hover(root);
    toggle(root).click();
    await Promise.resolve();
    expect(panel()).not.toBeNull();
    // Leaving the text editor must not unmount the panel under the pointer: it used
    // to vanish here, which is what swallowed the click on its own controls.
    startEditing("expenses", 0);
    await Promise.resolve();
    endEdit("select-block");
    await Promise.resolve();
    expect(panel()).not.toBeNull();
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

it("does NOT open the property editor when the block is clicked into — its keys still leave the buffer", async () => {
  load();
  const { root, dispose } = mountBlock();
  try {
    // Clicking a block edits IT, and opens nothing: the property editor appears only when
    // it is asked for. The block's `tine.*` configuration still leaves the buffer (the same
    // set a sheet cell hides, properties.ts), so the body is what the buffer shows.
    startEditing("expenses", 0);
    await Promise.resolve();
    expect(panel()).toBeNull();
    const bufferText = editorIn(root).value();
    expect(bufferText).toContain("Expenses");
    expect(bufferText).not.toContain("tine.view");
    expect(bufferText).not.toContain("tine.fields");
    expect(bufferText).not.toContain("tine.vocabulary");
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

it("opens while the block is being edited — the block you are typing in keeps its trigger", async () => {
  loadPlain();
  const { root, dispose } = mountBlock("note");
  try {
    // Regression: the panel opens only when it is asked for (a click on the trigger), and
    // the trigger lived in the RENDERED branch alone. Typing in a block therefore made its
    // own properties unreachable — while the inline editor's `#` dropdown was right there.
    startEditing("note", "Note".length);
    editorIn(root).focus();
    hover(root);
    expect(root.querySelector(".block-properties-toggle")).not.toBeNull();
    toggle(root).click();
    await Promise.resolve();
    expect(panel()).not.toBeNull();
    expect(document.body.querySelector(".block-properties-tags-add")).not.toBeNull();
  } finally {
    dispose();
    endEdit("page-navigation");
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
    // The write is the panel's own kind of write: a property of the block (ADR 0094), so the
    // sentence keeps the words the person wrote.
    expect(blockProperty("lunch", "tags")).toBe("restaurants, work, dinner");
    expect(doc.byId.lunch.raw).not.toContain("#dinner");
    // And the chips follow it — the property's own order.
    expect([...document.body.querySelectorAll(".block-properties-tag-chips .tags-editor-chip-text")].map((el) => el.textContent))
      .toEqual(["restaurants", "work", "dinner"]);
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

/** A graph where one tag declares a field with a STARTING VALUE (ADR 0093) and another declares a
 *  field with none: adding the tag gives the block the first, and only the first. */
function loadSeedable(): void {
  setDoc({
    byId: { bench: node("bench", "Bench press\n#Workout") },
    pages: [
      { name: page, kind: "page", title: page, preBlock: null, roots: ["bench"], format: "md", readOnly: false, guide: false },
      { name: "Workout", kind: "page", title: "Workout", preBlock: "tine.fields:: reps=number", roots: [], format: "md", readOnly: false, guide: false },
      { name: "Expense", kind: "page", title: "Expense", preBlock: "tine.fields:: amount=number;paid=checkbox\ntine.defaults:: amount=0", roots: [], format: "md", readOnly: false, guide: false },
    ],
    feed: [page],
    loaded: true,
  });
}

it("gives the block the tag's own starting values when the tag is added, and takes them back when it goes", async () => {
  loadSeedable();
  const { root, dispose } = mountBlock("bench");
  try {
    hover(root);
    toggle(root).click();
    await Promise.resolve();
    document.body.querySelector<HTMLButtonElement>(".block-properties-tags-add")!.click();
    await Promise.resolve();
    const input = document.body.querySelector<HTMLInputElement>(".tags-editor-input")!;
    input.value = "Expense";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await Promise.resolve();
    // Tagging wrote the tag (as the block's own `tags::`, never `#tag` in its text, ADR 0094)
    // AND the properties the tag declares: `amount` at the value the tag page says records start
    // at, `paid` at `false` (a declared box is a box).
    expect(blockProperty("bench", "tags")).toBe("Expense");
    expect(doc.byId.bench.raw).not.toContain("#Expense");
    expect(blockProperty("bench", "amount")).toBe("0");
    expect(blockProperty("bench", "paid")).toBe("false");
    // #Workout declares `reps` with no starting value, so nothing was invented for it.
    expect(blockProperty("bench", "reps")).toBeNull();
    // Untagging takes back what the tag gave: the row it added disappears with it. (The chip's
    // remove is a mousedown handler — a click never reaches it.)
    document.body.querySelector<HTMLButtonElement>(".tags-editor-chip-remove")!
      .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    await Promise.resolve();
    expect(blockProperty("bench", "tags")).toBeNull();
    expect(blockProperty("bench", "amount")).toBeNull();
    expect(blockProperty("bench", "paid")).toBeNull();
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

/** A tag that declares one of the SUBSTRATE's own fields (`deadline`, `state`, …), which is how a
 *  class says a record of it HAS a plan date (ADR 0093). */
function loadDeclaredDeadline(): void {
  setDoc({
    byId: { bench: node("bench", "Bench press\n#test") },
    pages: [
      { name: page, kind: "page", title: page, preBlock: null, roots: ["bench"], format: "md", readOnly: false, guide: false },
      { name: "test", kind: "page", title: "test", preBlock: "tine.fields:: deadline=deadline;amount=number", roots: [], format: "md", readOnly: false, guide: false },
    ],
    feed: [page],
    loaded: true,
  });
}

it("gives the block a ROW for every field its tag declares — and the Deadline row opens its picker", async () => {
  loadDeclaredDeadline();
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <><Block id="bench" /><DatePicker /></>, root);
  try {
    hover(root);
    toggle(root).click();
    await Promise.resolve();
    const declared = () => [...document.body.querySelectorAll<HTMLElement>(".block-properties-declared")];
    // The class's own column and the substrate field it declares are ROWS, in the shape every row
    // has: the key, the tag that declares it, and the declared type.
    expect(declared().map((row) => ({
      key: row.querySelector(".block-properties-key")?.firstChild?.textContent,
      tag: row.querySelector(".block-properties-key-tag")?.textContent,
      type: row.querySelector(".block-properties-type")?.textContent,
    }))).toEqual([
      { key: "amount", tag: "#test", type: renderText(fieldTypeLabel("number")) },
      { key: fieldLabel("deadline"), tag: "#test", type: renderText(builtinTypeLabel("deadline")) },
    ]);
    // The property row's value cell is EMPTY: the field is laid out, not written.
    expect(declared()[0].querySelector<HTMLInputElement>("input")!.value).toBe("");
    expect(doc.byId.bench.raw).not.toContain("amount::");
    // The substrate's own field keeps ITS control: one click opens the same picker the block's
    // `DEADLINE:` chip uses, and writes nothing until a day is chosen.
    declared()[1].querySelector<HTMLElement>(".block-properties-declared-value")!.click();
    await Promise.resolve();
    expect(document.body.querySelector(".date-picker")).not.toBeNull();
    expect(doc.byId.bench.raw).not.toContain("deadline::");
    expect(doc.byId.bench.raw).not.toContain("DEADLINE:");
  } finally {
    dispose();
    closeDatePicker();
    clearTransientLayersForTest();
    document.body.innerHTML = "";
  }
});

/** A block carrying TWO classes that declare the SAME property, with different types (ADR 0087's
 *  union would otherwise hide which class a row came from). */
function loadSharedKey(): void {
  setDoc({
    byId: { lunch: node("lunch", "Lunch #Expense #Business\namount:: 12") },
    pages: [
      { name: page, kind: "page", title: page, preBlock: null, roots: ["lunch"], format: "md", readOnly: false, guide: false },
      { name: "Expense", kind: "page", title: "Expense", preBlock: "tine.fields:: amount=number\ncolor:: red", roots: [], format: "md", readOnly: false, guide: false },
      { name: "Business", kind: "page", title: "Business", preBlock: "tine.fields:: amount=text;client=ref", roots: [], format: "md", readOnly: false, guide: false },
    ],
    feed: [page],
    loaded: true,
  });
}

it("says which tag a declared property row belongs to", async () => {
  loadSharedKey();
  const { root, dispose } = mountBlock("lunch");
  try {
    hover(root);
    toggle(root).click();
    await Promise.resolve();
    const row = [...document.body.querySelectorAll<HTMLElement>(".block-properties-row")]
      .find((el) => el.querySelector(".block-properties-key")?.textContent?.includes("amount"))!;
    // Both classes declare `amount`: the FIRST tag to declare a key owns it (ADR 0087), and the row
    // names it — in the tag's own colour, so two classes with one property can never be confused.
    const owner = row.querySelector<HTMLElement>(".block-properties-key-tag")!;
    expect(owner.textContent).toBe("#Expense");
    expect(owner.style.getPropertyValue("--tine-tag-color")).toBe(BLOCK_COLOR_SWATCH.red);
    // A key the block does NOT carry has no CARRIED row — it belongs to the class's empty shape
    // instead, and there it names the class that declares it (#Business), since Expense declared
    // `amount` first and owns that one. So the two readings never contradict each other.
    const carried = [...document.body.querySelectorAll<HTMLElement>(".block-properties-row:not(.block-properties-declared)")]
      .find((el) => el.querySelector(".block-properties-key")?.textContent?.includes("client"));
    expect(carried).toBeUndefined();
    const declared = [...document.body.querySelectorAll<HTMLElement>(".block-properties-declared")]
      .find((el) => el.querySelector(".block-properties-key")?.firstChild?.textContent === "client")!;
    expect(declared.querySelector(".block-properties-key-tag")?.textContent).toBe("#Business");
    expect(declared.querySelector<HTMLInputElement>("input")?.value).toBe("");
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

it("populates the editor with the fields the block's tags declare — and writes only what is typed", async () => {
  loadTaggedSchema();
  const { root, dispose } = mountBlock("bench");
  try {
    hover(root);
    toggle(root).click();
    await Promise.resolve();
    const declared = () => [...document.body.querySelectorAll<HTMLElement>(".block-properties-declared")];
    const keys = () => declared().map((row) => row.querySelector(".block-properties-key")?.firstChild?.textContent);
    // The class's three columns are there the moment the block wears the tag — nothing to go find,
    // and every one of them names its owner.
    expect(keys()).toEqual(["sets", "reps", "weight"]);
    expect(declared().map((row) => row.querySelector(".block-properties-key-tag")?.textContent))
      .toEqual(["#Workout", "#Workout", "#Workout"]);
    expect(declared().every((row) => row.querySelector<HTMLInputElement>("input")!.value === "")).toBe(true);
    expect(blockProperty("bench", "sets")).toBeNull();
    // Typing into a row writes THAT property, once; the row is then the block's own, so it is no
    // longer part of the class's empty shape.
    const input = declared()[0].querySelector<HTMLInputElement>("input")!;
    input.value = "4";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
    expect((blockProperty("bench", "sets") ?? "").trim()).toBe("4");
    expect(keys()).toEqual(["reps", "weight"]);
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

it("shows a tag's declared start value as the empty cell's hint, never as a value", async () => {
  setDoc({
    byId: { bench: node("bench", "Bench press\n#Workout") },
    pages: [
      { name: page, kind: "page", title: page, preBlock: null, roots: ["bench"], format: "md", readOnly: false, guide: false },
      { name: "Workout", kind: "page", title: "Workout", preBlock: "tine.fields:: sets=number\ntine.defaults:: sets=5", roots: [], format: "md", readOnly: false, guide: false },
    ],
    feed: [page],
    loaded: true,
  });
  const { root, dispose } = mountBlock("bench");
  try {
    hover(root);
    toggle(root).click();
    await Promise.resolve();
    const input = document.body.querySelector<HTMLInputElement>(".block-properties-declared input")!;
    // Empty because the FILE has nothing; the tag's `Starts at` value is where it would begin.
    expect(input.value).toBe("");
    expect(input.placeholder).toBe("5");
    expect(blockProperty("bench", "sets")).toBeNull();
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

// ADR 0095/0096: a tag the block still spells in its SENTENCE — `#test`, which an older build
// appended to these very blocks — has no home of its own. The panel's tags row IS the tags' home,
// so that is where the sentence's spelling is offered up: one click moves it onto the block's own
// line, where the chips above and the hidden `tags::` row are it, in one guarded undoable step.
it("moves a tag the sentence still spells onto the block's own line", async () => {
  setDoc({
    byId: { b: node("b", "Hello #test") },
    pages: [{ name: page, kind: "page", title: page, preBlock: null, roots: [], format: "md", readOnly: false, guide: false }],
    feed: [page],
    loaded: true,
  });
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <Block id="b" />, root);
  try {
    hover(root);
    toggle(root).click();
    await Promise.resolve();
    const action = panel()!.querySelector<HTMLButtonElement>(".block-properties-inline-tags-action");
    expect(action).not.toBeNull();
    action!.click();
    await vi.waitFor(() => expect(doc.byId.b.raw).toBe("Hello\ntags:: test"));
    // The offer goes away with the spelling it existed for.
    await vi.waitFor(() => expect(panel()!.querySelector(".block-properties-inline-tags-action")).toBeNull());
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});


// ADR 0096: a substrate field the block CARRIES is a row here. `tagSchema.ts` says a built-in is
// not a property line, so `state`, `priority` and the plan dates had no row: the offer row appears
// only for a field the block LACKS, and a `DEADLINE:` line is not a property — so a block whose tag
// declares `deadline` and which HAS one showed that deadline nowhere in this panel.
it("shows the substrate fields the block carries, and clears a plan date in its own spelling", async () => {
  setDoc({
    byId: { b: node("b", "TODO  Hello\nDEADLINE: <2026-12-26 Sat 21:31>\ntags:: test") },
    pages: [
      { name: page, kind: "page", title: page, preBlock: null, roots: [], format: "md", readOnly: false, guide: false },
      { name: "test", kind: "page", title: "test", preBlock: "tine.fields:: deadline=deadline", roots: [], format: "md", readOnly: false, guide: false },
    ],
    feed: [page],
    loaded: true,
  });
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <Block id="b" />, root);
  try {
    hover(root);
    toggle(root).click();
    await Promise.resolve();
    const labels = () => [...panel()!.querySelectorAll(".block-properties-key")].map((el) => el.textContent ?? "");
    expect(labels().some((label) => /state/i.test(label))).toBe(true);
    expect(labels().some((label) => /deadline/i.test(label))).toBe(true);
    // A plan date renders as the date chip a date property does, not as a bare string, and the
    // row says which tag declares it.
    const deadlineRow = () => [...panel()!.querySelectorAll<HTMLElement>(".block-properties-facet-row")]
      .find((el) => /deadline/i.test(el.textContent ?? ""))!;
    expect(deadlineRow().querySelector(".date-chip")?.textContent).toContain("2026-12-26");
    expect(deadlineRow().querySelector(".block-properties-key-tag")?.textContent).toContain("test");
    // ✕ removes the PLANNING line itself — the spelling Logseq reads, and the one the block's
    // deadline facet comes from. It must never become a `deadline::` property, which is a second
    // spelling for one fact and would leave the facet empty.
    deadlineRow().querySelector<HTMLButtonElement>(".block-properties-remove")!.click();
    await vi.waitFor(() => expect(doc.byId.b.raw).not.toContain("DEADLINE:"));
    expect(doc.byId.b.raw).not.toContain("deadline::");
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

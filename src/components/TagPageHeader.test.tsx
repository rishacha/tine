// A tag page IS a database (ADR 0087), and its two most useful facts must be visible without
// discovery: WHAT kind of page this is (the banner above the title), and that the tag has
// properties of its own — its COLOUR first, the property every surface a tag appears on reads
// (tagColors.ts is the one reader) — editable under the title. Every write here goes through
// `setPageProperty`, the guarded page save.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { JSX } from "solid-js";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { readPageProperties, readPageProperty, resetStore } from "../document";
import { setDoc } from "../document/model";
import { BLOCK_COLOR_SWATCH } from "../blockColors";
import { TagPageBanner, TagPageProperties, tagPageShowsProperty } from "./TagPageHeader";

beforeAll(initParser);
afterEach(() => {
  resetStore();
  document.body.innerHTML = "";
});

/** A tag page: the page named like a tag, whose own properties ARE the tag's settings. */
function load(preBlock: string | null = null, readOnly = false) {
  setDoc({
    loaded: true, feed: [],
    pages: [{ name: "Expense", kind: "page", title: "Expense", preBlock, roots: [], format: "md", readOnly, guide: false }],
    byId: {},
  });
}

function mount(view: () => JSX.Element) {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const dispose = render(view, root);
  return { root, dispose };
}

const swatch = (root: HTMLElement, name: string) =>
  root.querySelector<HTMLButtonElement>(`.tag-page-swatch[aria-label="${name}"]`)!;
const rowFor = (root: HTMLElement, key: string) =>
  [...root.querySelectorAll<HTMLElement>(".tag-page-prop-row")]
    .find((el) => el.querySelector(".tag-page-prop-key")?.textContent === key);
const button = (root: HTMLElement, text: string) =>
  [...root.querySelectorAll("button")].find((el) => el.textContent?.trim() === text) as HTMLButtonElement;
const rowKeys = (root: HTMLElement) =>
  [...root.querySelectorAll(".tag-page-prop-key")].map((el) => el.textContent);

describe("a tag page says what it is (ADR 0087)", () => {
  it("shows the tag page badge, the tag in its own colour, and what the page holds", () => {
    load("color:: red");
    const { root, dispose } = mount(() => <TagPageBanner pageName="Expense" />);
    try {
      expect(root.querySelector(".tag-page-badge")?.textContent).toBe("Tag page");
      const chip = root.querySelector<HTMLElement>(".tag-page-banner-tag")!;
      expect(chip.textContent).toBe("#Expense");
      // The colour is the tag's OWN page property — the same one every tag surface reads.
      expect(chip.style.getPropertyValue("--tine-tag-color")).toBe(BLOCK_COLOR_SWATCH.red);
      expect(root.querySelector(".tag-page-banner-hint")?.textContent).toContain("#Expense");
    } finally {
      dispose();
    }
  });

  it("invents no colour for a tag whose page declares none", () => {
    load();
    const { root, dispose } = mount(() => <TagPageBanner pageName="Expense" />);
    try {
      const chip = root.querySelector<HTMLElement>(".tag-page-banner-tag")!;
      expect(chip.style.getPropertyValue("--tine-tag-color")).toBe("");
    } finally {
      dispose();
    }
  });
});

describe("the tag's properties are editable under the title", () => {
  it("leads with the colour, and leaves the keys that have their own editors out", () => {
    load("owner:: Risha\ntine.fields:: amount=number\ntine.tag-table:: true\nat:: 2026-12-25 16:00");
    const { root, dispose } = mount(() => <TagPageProperties pageName="Expense" />);
    try {
      // The colour is the DEFAULT property of a tag: it leads the list, and every tag has it. The
      // declared field follows it as a COLUMN with its type, then every builtin column the
      // substrate offers, then the plain page properties.
      expect(rowKeys(root)).toEqual(["Colour", "amount", "State", "Priority", "Scheduled", "Deadline", "Tags", "Page", "owner"]);
      // The schema has the column editor above the table, `tine.tag-table` has the Table toggle,
      // and `at` is Tine's record stamp (ADR 0088): nobody types it, so no row offers it.
      expect(root.textContent).not.toContain("tine.fields");
      expect(root.textContent).not.toContain("tine.tag-table");
      expect(root.textContent).not.toContain("at::");
      expect(rowFor(root, "owner")!.querySelector<HTMLInputElement>(".tag-page-prop-input")!.value).toBe("Risha");
    } finally {
      dispose();
    }
  });

  it("writes the tag's colour to the page, and clears it again", async () => {
    load("owner:: Risha");
    const { root, dispose } = mount(() => <TagPageProperties pageName="Expense" />);
    try {
      expect(root.querySelector(".tag-page-color-value")?.textContent).toBe("No colour");
      swatch(root, "green").click();
      await Promise.resolve();
      expect(readPageProperty("Expense", "color")).toBe("green");
      expect(swatch(root, "green").getAttribute("aria-pressed")).toBe("true");
      expect(root.querySelector(".tag-page-color-value")?.textContent).toBe("green");
      // Still one colour row, above the others, whatever the reader did before.
      expect(rowKeys(root)).toEqual(["Colour", "State", "Priority", "Scheduled", "Deadline", "Tags", "Page", "owner"]);
      swatch(root, "No colour").click();
      await Promise.resolve();
      expect(readPageProperty("Expense", "color")).toBeNull();
      expect(swatch(root, "No colour").getAttribute("aria-pressed")).toBe("true");
    } finally {
      dispose();
    }
  });

  it("keeps a colour the author wrote by hand, though no swatch matches it", () => {
    load("color:: #ff8800");
    const { root, dispose } = mount(() => <TagPageProperties pageName="Expense" />);
    try {
      expect(root.querySelector(".tag-page-color-value")?.textContent).toBe("#ff8800");
      expect(swatch(root, "green").getAttribute("aria-pressed")).toBe("false");
    } finally {
      dispose();
    }
  });

  it("edits a declared property in place, and removes it", async () => {
    load("owner:: Risha");
    const { root, dispose } = mount(() => <TagPageProperties pageName="Expense" />);
    try {
      const input = rowFor(root, "owner")!.querySelector<HTMLInputElement>(".tag-page-prop-input")!;
      input.value = "Risha K";
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
      expect(readPageProperty("Expense", "owner")).toBe("Risha K");
      rowFor(root, "owner")!.querySelector<HTMLButtonElement>(".tag-page-remove")!.click();
      await Promise.resolve();
      // The key leaves the file with its line — never an `owner::` with an empty value.
      expect(readPageProperties("Expense")).toEqual([]);
    } finally {
      dispose();
    }
  });

  it("marks the substrate's own fields apart from the tag's declared properties", async () => {
    load("tine.fields:: reps=number");
    const { root, dispose } = mount(() => <TagPageProperties pageName="Expense" />);
    try {
      // `Deadline` is the SUBSTRATE's field, listed here on every tag page whether or not this tag
      // declares it — so the row is marked as the substrate's, and, not being declared, marked
      // again as merely listed (the styles put the accent and the dashed edge on it).
      const deadline = rowFor(root, "Deadline")!;
      expect(deadline.classList.contains("tag-page-field-builtin")).toBe(true);
      expect(deadline.classList.contains("tag-page-field-undeclared")).toBe(true);
      // The tag's OWN property is neither: it is on screen because the tag declares it.
      const reps = rowFor(root, "reps")!;
      expect(reps.classList.contains("tag-page-field-builtin")).toBe(false);
      expect(reps.classList.contains("tag-page-field-undeclared")).toBe(false);
      // Declaring it makes it the tag's own column: the "merely listed" mark goes with the `+`.
      (deadline.querySelector(".tag-page-declare") as HTMLButtonElement).click();
      await Promise.resolve();
      expect(rowFor(root, "Deadline")!.classList.contains("tag-page-field-undeclared")).toBe(false);
      expect(rowFor(root, "Deadline")!.classList.contains("tag-page-field-builtin")).toBe(true);
    } finally {
      dispose();
    }
  });

  it("sets the value a declared field STARTS at, and takes it back with the field", async () => {
    load("tine.fields:: reps=number;unit=text");
    const { root, dispose } = mount(() => <TagPageProperties pageName="Expense" />);
    try {
      // A tag page LISTS the substrate's own fields whether or not the tag declares them (a column a
      // table can show either way), so only a DECLARED field has a starting value — and the row that
      // is not declared yet carries the one click that declares it (ADR 0093).
      const defaults = () => [...root.querySelectorAll<HTMLInputElement>(".tag-page-field-row .tag-page-default")];
      expect(defaults().length).toBe(2);
      expect(rowFor(root, "Tags")!.querySelector(".tag-page-default")).toBeNull();
      expect(rowFor(root, "Page")!.querySelector(".tag-page-default")).toBeNull();
      expect(rowFor(root, "Deadline")!.querySelector(".tag-page-default")).toBeNull();
      expect(rowFor(root, "Deadline")!.querySelector(".tag-page-declare")).not.toBeNull();
      const input = () => rowFor(root, "reps")!.querySelector<HTMLInputElement>(".tag-page-default")!;
      expect(input().value).toBe("");
      input().value = "8";
      input().dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
      // One `key=value` line beside the schema, and the row reads it back.
      expect(readPageProperty("Expense", "tine.defaults")).toBe("reps=8");
      expect(input().value).toBe("8");
      // The Deadline row is AVAILABLE on every tag page, but until the tag declares it a record is
      // never offered it: the + is that declaration, and the starting-value editor appears with it.
      (rowFor(root, "Deadline")!.querySelector(".tag-page-declare") as HTMLButtonElement).click();
      await Promise.resolve();
      expect(readPageProperty("Expense", "tine.fields")).toBe("reps=number;unit=text;deadline=deadline");
      expect(rowFor(root, "Deadline")!.querySelector(".tag-page-declare")).toBeNull();
      const deadline = rowFor(root, "Deadline")!.querySelector<HTMLInputElement>(".tag-page-default")!;
      deadline.value = "2026-12-31";
      deadline.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
      expect(readPageProperty("Expense", "tine.defaults")).toBe("reps=8;deadline=2026-12-31");
      // It is never a text row of its own: this editor is its ONE editor.
      expect(rowKeys(root)).not.toContain("tine.defaults");
      // Removing the column takes ITS starting value with it — and only its own: a default for a
      // field the tag no longer declares could never be applied to a record.
      rowFor(root, "reps")!.querySelector<HTMLButtonElement>(".tag-page-remove")!.click();
      await Promise.resolve();
      expect(readPageProperty("Expense", "tine.defaults")).toBe("deadline=2026-12-31");
    } finally {
      dispose();
    }
  });

  it("adds a property, and says why a key Tine manages or one that exists cannot be", async () => {
    load("owner:: Risha");
    const { root, dispose } = mount(() => <TagPageProperties pageName="Expense" />);
    try {
      button(root, "Add a property").click();
      const [keyInput, valueInput] = [...root.querySelectorAll<HTMLInputElement>(".tag-page-prop-add input")];
      const type = async (nextKey: string, nextValue: string) => {
        keyInput.value = nextKey;
        keyInput.dispatchEvent(new Event("input", { bubbles: true }));
        valueInput.value = nextValue;
        valueInput.dispatchEvent(new Event("input", { bubbles: true }));
        await Promise.resolve();
      };
      const refusal = () => root.querySelector(".tag-page-prop-refusal")?.textContent ?? "";
      // A key Tine owns: refused while typing, with the confirming action unavailable.
      await type("id", "x");
      expect(refusal()).toContain("id");
      expect(button(root, "Add").disabled).toBe(true);
      expect(readPageProperty("Expense", "id")).toBeNull();
      // A key the page already has: its row is above.
      await type("owner", "someone else");
      expect(refusal()).toContain("owner");
      expect(readPageProperty("Expense", "owner")).toBe("Risha");
      // An ordinary key: written, and the form closes onto the new row.
      await type("amount", "12");
      expect(refusal()).toBe("");
      button(root, "Add").click();
      await Promise.resolve();
      expect(readPageProperty("Expense", "amount")).toBe("12");
      expect(rowKeys(root).sort()).toEqual(["Colour", "amount", "State", "Priority", "Scheduled", "Deadline", "Tags", "Page", "owner"].sort());
    } finally {
      dispose();
    }
  });

  it("lists every column of the tag with its type, and keeps the type editable", () => {
    load("tine.fields:: sets=number;status=enum:todo,doing;deadline=deadline\nowner:: Risha");
    const { root, dispose } = mount(() => <TagPageProperties pageName="Expense" />);
    try {
      // One list: the colour, then the tag's COLUMNS — each with the type that makes it a column —
      // then its plain page properties. The raw `tine.fields::` string is never a row, and every
      // builtin column is present whether or not a record carries a value.
      expect(rowKeys(root)).toEqual(["Colour", "sets", "status", "Deadline", "State", "Priority", "Scheduled", "Tags", "Page", "owner"]);
      const row = (key: string) => rowFor(root, key)!;
      const type = (key: string) => row(key).querySelector<HTMLSelectElement>("select")!;
      expect(type("sets").value).toBe("number");
      expect(type("status").value).toBe("enum");
      // A BUILTIN column is a column like any other: it is listed with its own type, which the
      // substrate owns — so it is shown, never redeclared.
      expect(row("Deadline").querySelector("select")).toBeNull();
      expect(row("Deadline").querySelector(".tag-page-prop-type")?.textContent).toBe("date");
      expect(row("status").querySelector<HTMLInputElement>("input.tag-page-name")!.value).toBe("todo, doing");
      // A type change goes through the ONE schema writer, in place.
      type("sets").value = "date";
      type("sets").dispatchEvent(new Event("change", { bubbles: true }));
      expect(readPageProperty("Expense", "tine.fields")).toBe("sets=date;status=enum:todo,doing;deadline=deadline");
      // A choice column's members stay editable from this list too.
      const choices = row("status").querySelector<HTMLInputElement>("input.tag-page-name")!;
      choices.value = "todo, doing, done";
      choices.dispatchEvent(new Event("change", { bubbles: true }));
      expect(readPageProperty("Expense", "tine.fields")).toBe("sets=date;status=enum:todo,doing,done;deadline=deadline");
      // Removing a column removes the FIELD — its type goes with it — never the page property.
      row("status").querySelector<HTMLButtonElement>(".tag-page-remove")!.click();
      expect(readPageProperty("Expense", "tine.fields")).toBe("sets=date;deadline=deadline");
      expect(readPageProperty("Expense", "owner")).toBe("Risha");
    } finally {
      dispose();
    }
  });

  it("offers a Choice when adding a property, and writes the tag's schema", async () => {
    load("owner:: Risha");
    const { root, dispose } = mount(() => <TagPageProperties pageName="Expense" />);
    try {
      button(root, "Add a property").click();
      const keyInput = [...root.querySelectorAll<HTMLInputElement>(".tag-page-prop-add input")][0];
      keyInput.value = "status";
      keyInput.dispatchEvent(new Event("input", { bubbles: true }));
      await Promise.resolve();
      // The type list is the column editor's, because a property of a tag IS a field of its class:
      // the choice type — the enum this page had no way to declare — is offered here too, and so
      // is `geo` (a place, ADR 0098), whose label is what a column is called.
      const type = root.querySelector<HTMLSelectElement>(".tag-page-prop-add select")!;
      expect([...type.options].map((option) => option.textContent)).toEqual([
        "Page property", "text", "number", "date", "datetime", "checkbox", "list", "ref", "location", "choice",
      ]);
      type.value = "enum";
      type.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
      // With no choices typed there is no type yet, so the confirming action waits.
      expect(button(root, "Add").disabled).toBe(true);
      const choices = [...root.querySelectorAll<HTMLInputElement>(".tag-page-prop-add input")][1];
      choices.value = "todo, doing";
      choices.dispatchEvent(new Event("input", { bubbles: true }));
      await Promise.resolve();
      button(root, "Add").click();
      await Promise.resolve();
      // A class field, written by the ONE schema writer — and no value on the tag page: a schema
      // describes what is there, it never creates (ADR 0085). The values live on the records.
      expect(readPageProperty("Expense", "tine.fields")).toBe("status=enum:todo,doing");
      expect(readPageProperty("Expense", "status")).toBeNull();
      // The new choice field is a row of this list (a column, with its type) beside the builtin
      // columns and the plain page property — and the page itself still carries no `status::`.
      expect(rowKeys(root)).toEqual(["Colour", "status", "State", "Priority", "Scheduled", "Deadline", "Tags", "Page", "owner"]);
    } finally {
      dispose();
    }
  });

  it("tells a read-only page's reader that its properties cannot be changed here", () => {
    load("owner:: Risha", true);
    const { root, dispose } = mount(() => <TagPageProperties pageName="Expense" />);
    try {
      expect(root.querySelector(".tag-page-readonly")?.textContent).toContain("read-only");
      expect(rowFor(root, "owner")!.querySelector<HTMLInputElement>(".tag-page-prop-input")!.disabled).toBe(true);
      expect(swatch(root, "green").disabled).toBe(true);
      // No add row at all: there is nothing to add to a page that cannot be written.
      expect(button(root, "Add a property")).toBeUndefined();
      swatch(root, "green").click();
      expect(readPageProperty("Expense", "color")).toBeNull();
    } finally {
      dispose();
    }
  });

  it("leaves the keys that have their own editors to those editors", () => {
    // Page.tsx keeps its read-only header rows for exactly what this answers false for, so the
    // two surfaces together show every property exactly once.
    expect(["color", "Color", "owner"].map(tagPageShowsProperty)).toEqual([true, true, true]);
    // Tine manages `tine.*` (and the schema has the column editor above the table), and `at` is a
    // record stamp nobody types: each keeps the surface it always had. The answer needs no loaded
    // page and no property list — a header row must cost no parse (2000-block page budgets).
    expect(["tine.fields", "tine.tag-table", "tine.table-widths", "id", "at"].map(tagPageShowsProperty))
      .toEqual([false, false, false, false, false]);
  });
});

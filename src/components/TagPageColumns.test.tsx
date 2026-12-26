// A tag page IS a database (ADR 0087), so what the page is and what its columns ARE must be
// visible — not hidden behind a right-click. These pin the marker strip and the column editor:
// adding a column, changing its fixed type, and removing it, each writing `tine.fields::`
// through the ONE schema writer (`sheet/tagSchemaWrites`).
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { readPageProperty, resetStore, setPageProperty } from "../document";
import { setDoc } from "../document/model";
import { TagPageColumns } from "./TagPageColumns";

beforeAll(initParser);
afterEach(() => {
  resetStore();
  document.body.innerHTML = "";
});

function load(preBlock: string | null = null) {
  setDoc({
    loaded: true, feed: [],
    pages: [{ name: "Expense", kind: "page", title: "Expense", preBlock, roots: [], format: "md", readOnly: false, guide: false }],
    byId: {},
  });
}

function mount() {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const dispose = render(() => <TagPageColumns pageName="Expense" rows={3} />, root);
  return { root, dispose };
}

const button = (root: HTMLElement, text: string) =>
  [...root.querySelectorAll("button")].find((el) => el.textContent?.trim() === text) as HTMLButtonElement;

const pick = (select: HTMLSelectElement, value: string) => {
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
};

describe("tag page column editor (ADR 0087)", () => {
  it("says what the page is: the tag, its rows, its columns and its schema state", () => {
    load();
    const { root, dispose } = mount();
    expect(root.querySelector(".tag-page-ref")?.textContent).toBe("#Expense");
    expect(root.textContent).toContain("3 rows");
    expect(root.textContent).toContain("0 columns");
    expect(root.textContent).toContain("no schema yet");
    dispose();
  });

  it("adds a column with a fixed type, writing the page's tine.fields schema", () => {
    load();
    const { root, dispose } = mount();
    button(root, "Add column").click();
    const name = root.querySelector(".tag-page-name") as HTMLInputElement;
    name.value = "amount";
    name.dispatchEvent(new Event("input", { bubbles: true }));
    pick(root.querySelector(".tag-page-add-form .tag-page-type") as HTMLSelectElement, "number");
    button(root, "Add").click();
    expect(readPageProperty("Expense", "tine.fields")).toBe("amount=number");
    // The strip's count follows the schema.
    expect(root.textContent).toContain("1 column");
    dispose();
  });

  it("retypes and removes a declared column", () => {
    load();
    setPageProperty("Expense", "tine.fields", "amount=number");
    const { root, dispose } = mount();
    button(root, "Columns").click();
    const row = root.querySelector(".tag-page-column-row")!;
    expect(row.querySelector(".tag-page-column-name")?.textContent).toBe("amount");
    pick(row.querySelector(".tag-page-type") as HTMLSelectElement, "date");
    expect(readPageProperty("Expense", "tine.fields")).toBe("amount=date");
    // Re-query: the retype re-rendered the list, so the earlier node is detached.
    (root.querySelector(".tag-page-column-row .tag-page-remove") as HTMLButtonElement).click();
    expect(readPageProperty("Expense", "tine.fields")).toBe(null);
    dispose();
  });

  it("never writes a blank column name", () => {
    load();
    const { root, dispose } = mount();
    button(root, "Add column").click();
    button(root, "Add").click();
    expect(readPageProperty("Expense", "tine.fields")).toBe(null);
    dispose();
  });

  it("declares a BUILTIN column by its bare name, not a user property of the same name", () => {
    load();
    const { root, dispose } = mount();
    button(root, "Add column").click();
    const name = root.querySelector(".tag-page-add-form .tag-page-name") as HTMLInputElement;
    name.value = "deadline";
    name.dispatchEvent(new Event("input", { bubbles: true }));
    pick(root.querySelector(".tag-page-add-form .tag-page-type") as HTMLSelectElement, "date");
    button(root, "Add").click();
    // `deadline` IS a column — the substrate's — and the schema spells a builtin column `x=x`
    // (`parseFields` admits a builtin only when its token IS the name). `deadline=date`, which is
    // what a typed builtin name used to write, is dropped: the column silently never appeared,
    // which is exactly what a reader reports as "deadline isn't a column".
    expect(readPageProperty("Expense", "tine.fields")).toBe("deadline=deadline");
    button(root, "Columns").click();
    const row = [...root.querySelectorAll<HTMLElement>(".tag-page-column-row")][0];
    expect(row.querySelector(".tag-page-column-name")?.textContent).toBe("Deadline");
    expect(row.querySelector(".tag-page-type")).toBeNull();
    expect(row.querySelector(".tag-page-prop-type")?.textContent).toBe("date");
    dispose();
  });

  it("offers a Choice type and writes the choices the author typed", () => {
    load();
    const { root, dispose } = mount();
    button(root, "Add column").click();
    const name = root.querySelector(".tag-page-add-form .tag-page-name") as HTMLInputElement;
    name.value = "status";
    name.dispatchEvent(new Event("input", { bubbles: true }));
    pick(root.querySelector(".tag-page-add-form .tag-page-type") as HTMLSelectElement, "enum");
    // The choices are the AUTHOR's: with none typed there is no type yet, so Add waits. Members
    // are never invented — an `enum:` with no values is not a type the schema admits.
    expect(button(root, "Add").disabled).toBe(true);
    const members = [...root.querySelectorAll<HTMLInputElement>(".tag-page-add-form .tag-page-name")][1];
    members.value = "todo, doing";
    members.dispatchEvent(new Event("input", { bubbles: true }));
    expect(button(root, "Add").disabled).toBe(false);
    button(root, "Add").click();
    // One schema writer, one spelling: `key=enum:members`.
    expect(readPageProperty("Expense", "tine.fields")).toBe("status=enum:todo,doing");
    dispose();
  });

  it("shows a choice column's choices, and keeps them editable", () => {
    load("tine.fields:: status=enum:todo,doing");
    const { root, dispose } = mount();
    button(root, "Columns").click();
    const row = [...root.querySelectorAll<HTMLElement>(".tag-page-column-row")]
      .find((el) => el.querySelector(".tag-page-column-name")?.textContent === "status")!;
    const listed = row.querySelector<HTMLInputElement>("input.tag-page-name")!;
    expect(listed.value).toBe("todo, doing");
    listed.value = "todo, doing, done";
    listed.dispatchEvent(new Event("change", { bubbles: true }));
    expect(readPageProperty("Expense", "tine.fields")).toBe("status=enum:todo,doing,done");
    dispose();
  });
});

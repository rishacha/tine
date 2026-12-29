// The property editor, and the row it hangs off. Two levels, because they fail
// independently: the component (the dropdown, the writes) and the wiring that opens
// it from a block's own property row — including the block that OWNS the view
// (`tine.view:: table` on that same block), whose `tine.*` keys are render-hidden in
// Rust and are therefore shown only when the block is writable: PropertyRows'
// editable-property exception.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { blockProperty, resetStore } from "../document";
import { setDoc } from "../document/model";
import { Block } from "./Block";
import { PropertyEditor } from "./PropertyEditor";

beforeAll(() => initParser());

afterEach(() => {
  resetStore();
  document.body.innerHTML = "";
});

function load(raw: string, readOnly = false): void {
  setDoc({
    byId: { b: { id: "b", raw, page: "Sheet", parent: null, children: [], collapsed: false } },
    pages: [{ name: "Sheet", kind: "page", title: "Sheet", preBlock: null, roots: ["b"], format: "md", readOnly, guide: false }],
    feed: ["Sheet"],
    loaded: true,
  });
}

function mount(node: () => import("solid-js").JSX.Element) {
  const root = document.createElement("div");
  document.body.append(root);
  return { root, dispose: render(node, root) };
}

const viewLabels = () => [...document.body.querySelectorAll(".property-editor-view")].map((el) => el.textContent);
const click = (el: Element) => el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

describe("the property editor", () => {
  it("offers the view kinds for tine.view and writes the chosen one", async () => {
    load("Expenses\ntine.view:: table");
    const root = document.createElement("div");
    document.body.append(root);
    const dispose = render(
      () => <PropertyEditor id="b" propertyKey="tine.view" value="table" mode="value" knownKeys={[]} x={10} y={10} onClose={() => {}} />,
      root,
    );
    try {
      await Promise.resolve();
      expect(viewLabels()).toEqual(["Table", "Grid", "Board", "Map"]);
      click([...document.body.querySelectorAll(".property-editor-view")].find((el) => el.textContent === "Board")!);
      await Promise.resolve();
      expect((blockProperty("b", "tine.view") ?? "").trim()).toBe("board");
      // The board axis is defaulted exactly as the `/Board` command does.
      expect((blockProperty("b", "tine.group-by") ?? "").trim()).toBe("state");
    } finally {
      dispose();
      document.body.innerHTML = "";
    }
  });

  it("suggests this app's property keys for the key field", async () => {
    load("Expenses\ntine.view:: table");
    const root = document.createElement("div");
    document.body.append(root);
    const dispose = render(
      () => <PropertyEditor id="b" propertyKey="" value="" mode="key" knownKeys={[]} x={10} y={10} onClose={() => {}} />,
      root,
    );
    try {
      await Promise.resolve();
      const suggestions = [...document.body.querySelectorAll(".property-editor-suggestion")].map((el) => el.textContent);
      expect(suggestions).toContain("tine.view");
      expect(suggestions).toContain("tine.vocabulary");
    } finally {
      dispose();
      document.body.innerHTML = "";
    }
  });

  it("keeps tine.view render-hidden on the block that owns the view, writable or not", async () => {
    // Pinned presentation: SheetGrid.test.tsx asserts the same for a grid-owning
    // block, and QueryMacroSource uses `tine.view` as its canonical hidden-property
    // fixture. `tine.*` keys are render-hidden in Rust (render_facets.rs) because a
    // view block consumes them as configuration, so the view dropdown CANNOT live on
    // this row — there is no row. PropertyRows keeps one hidden-key answerer instead
    // of a per-surface exception.
    for (const readOnly of [false, true]) {
      load("Expenses\ntine.view:: table\ntine.fields:: amount=number", readOnly);
      const { root, dispose } = mount(() => <Block id="b" />);
      try {
        expect(root.innerHTML).not.toContain("tine.view");
        expect(root.querySelector(".block-property-key")).toBeNull();
      } finally {
        dispose();
        document.body.innerHTML = "";
      }
    }
  });

  it("keeps that row off a read-only page", async () => {
    // The exception is licensed by editability alone: no handlers, no row.
    load("Expenses\ntine.view:: table", true);
    const { root, dispose } = mount(() => <Block id="b" />);
    try {
      expect(root.querySelector(".block-property-key")).toBeNull();
      expect(root.innerHTML).not.toContain("block-property");
    } finally {
      dispose();
      document.body.innerHTML = "";
    }
  });

  it("opens from a block's own property row and saves a typed value", async () => {
    load("Note\nstatus:: done");
    const { root, dispose } = mount(() => <Block id="b" />);
    try {
      const value = root.querySelector<HTMLElement>(".block-property-val");
      expect(root.innerHTML).toContain("block-property-val");
      value!.click();
      await Promise.resolve();
      expect(document.body.querySelector(".property-editor")).not.toBeNull();
      const input = document.body.querySelector<HTMLInputElement>(".property-editor-value-input")!;
      input.value = "in progress";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await Promise.resolve();
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await Promise.resolve();
      expect((blockProperty("b", "status") ?? "").trim()).toBe("in progress");
    } finally {
      dispose();
      document.body.innerHTML = "";
    }
  });
});

// The `#` picker APPLIES a tag to the block — its own `tags::` property, through the one
// property writer — and inserts NOTHING into the sentence (ADR 0095). This is the last gesture
// that used to place `#tag` in a person's text; `[[` remains how a page LINK gets into text.
import { editorIn, type EditorDriver } from "../tests/editorDriver";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { startEditing } from "../editorController";
import { initParser } from "../render/parse";
import { blockProperty, resetStore, undo } from "../document";
import { loadSingle } from "../document/workingSet";
import { doc } from "../document/model";
import type { BlockDto, PageDto, PageEntry } from "../types";
import { Block } from "./Block";
import { backend } from "../backend";

beforeAll(() => initParser());
afterEach(() => {
  resetStore();
  document.body.innerHTML = "";
});

const entry = (name: string): PageEntry => ({ name, kind: "page", date_key: null, path: `pages/${name}.md` });

function page(raw: string): PageDto {
  const block: BlockDto = { id: "b", raw, collapsed: false, children: [] };
  return { name: "Test page", kind: "page", title: "Test page", pre_block: null, format: "md", blocks: [block] };
}

function mount(node: () => import("solid-js").JSX.Element): { root: HTMLDivElement; dispose: () => void } {
  const root = document.createElement("div");
  document.body.appendChild(root);
  return { root, dispose: render(node, root) };
}

async function typeAt(textarea: EditorDriver, value: string) {
  textarea.focus();
  textarea.replaceText(value);
  textarea.select(value.length, value.length);
  textarea.reportInput({ bubbles: true, inputType: "insertText", data: value[value.length - 1] ?? null });
}

/** The picker row whose label is exactly `label`, taken the way a person takes it. */
function choose(label: string): void {
  const item = [...document.body.querySelectorAll<HTMLElement>(".autocomplete .ac-item")]
    .find((candidate) => candidate.querySelector(".ac-label")?.textContent === label);
  expect(item).toBeDefined();
  item!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
}

it("applies the tag to the block and leaves the sentence alone", async () => {
  vi.spyOn(backend(), "quickSwitch").mockResolvedValue([entry("test")]);
  loadSingle(page("Plan"));
  startEditing("b", "Plan".length);
  const { root, dispose } = mount(() => <Block id="b" />);
  try {
    const textarea = editorIn(root);
    await typeAt(textarea, "Plan #te");
    await vi.waitFor(() => expect([...document.body.querySelectorAll(".autocomplete .ac-label")].map((el) => el.textContent))
      .toContain("#test"));
    choose("#test");
    await vi.waitFor(() => expect(blockProperty("b", "tags")).toBe("test"));
    // The tag IS the block's own property, and the buffer the person is typing in is the
    // sentence alone: no `#test`, and no `tags::` line either — the panel's tags row is that
    // line's editor (ADR 0095), so applying a tag never edits what someone is writing.
    expect(textarea.value()).toBe("Plan");
    expect(doc.byId.b.raw).toBe("Plan\ntags:: test");
  } finally {
    dispose();
  }
});

it("is ONE undo step: Ctrl+Z takes back the tag with the trigger it consumed", async () => {
  vi.spyOn(backend(), "quickSwitch").mockResolvedValue([entry("test")]);
  loadSingle(page("Plan"));
  startEditing("b", "Plan".length);
  const { root, dispose } = mount(() => <Block id="b" />);
  try {
    await typeAt(editorIn(root), "Plan #te");
    await vi.waitFor(() => expect([...document.body.querySelectorAll(".autocomplete .ac-label")].map((el) => el.textContent))
      .toContain("#test"));
    choose("#test");
    await vi.waitFor(() => expect(blockProperty("b", "tags")).toBe("test"));
    undo();
    await Promise.resolve();
    // ONE step takes back the property AND the trigger it consumed: the text is what the person
    // had typed (`Plan #te`), and the tag is gone — never a half state.
    expect(blockProperty("b", "tags")).toBeNull();
    expect(doc.byId.b.raw).toBe("Plan #te");
  } finally {
    dispose();
  }
});

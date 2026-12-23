// The ref picker in a real DOM (render config / jsdom). It is portalled to the window
// body, so queries go through `document.body`, not the render host.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { RefPicker } from "./Picker";
import { buildVocabIndex, type VocabIndex } from "./index";
import { parseVocabulary, type VocabSourceNode } from "./parser";

const FOOD = "6650b2a1-0000-4000-8000-000000000001";
const DINING = "6650b2a3-0000-4000-8000-000000000003";
const RESTAURANTS = "6650b2a4-0000-4000-8000-000000000004";

function md(key: string, label: string, id: string, children: VocabSourceNode[] = []): VocabSourceNode {
  return { key, raw: `${label}\nid:: ${id}`, format: "md", children };
}

// The render config has no parser setup file, so init it here and build the index
// only once the wasm parser is ready (module scope is too early).
let index: VocabIndex;
beforeAll(async () => {
  await initParser();
  index = buildVocabIndex(
    parseVocabulary([md("food", "Food", FOOD, [md("dining", "Dining Out", DINING, [md("rest", "Restaurants", RESTAURANTS)])])]),
  );
});

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = "";
});

function open(props: Partial<Parameters<typeof RefPicker>[0]> = {}) {
  const onPick = vi.fn();
  const onClose = vi.fn();
  const host = document.createElement("div");
  document.body.appendChild(host);
  dispose = render(() => <RefPicker index={index} x={10} y={20} onPick={onPick} onClose={onClose} {...props} />, host);
  const input = document.body.querySelector<HTMLInputElement>(".vocab-picker-input")!;
  const labels = () => [...document.body.querySelectorAll(".vocab-picker-label")].map((el) => el.textContent);
  return { onPick, onClose, input, labels };
}

describe("RefPicker", () => {
  it("lists the vocabulary, path and all, and filters as you type", async () => {
    const { input, labels } = open();
    await Promise.resolve();
    expect(labels()).toEqual(["Food", "Dining Out", "Restaurants"]);
    expect(document.body.querySelectorAll(".vocab-picker-path")[2].textContent).toBe("Food › Dining Out › Restaurants");

    input.value = "din";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
    expect(labels()).toEqual(["Dining Out", "Restaurants"]);
  });

  it("marks the cell's current value", async () => {
    open({ current: RESTAURANTS });
    await Promise.resolve();
    const current = [...document.body.querySelectorAll(".vocab-picker-row")].filter((row) => row.classList.contains("current"));
    expect(current).toHaveLength(1);
    expect(current[0].textContent).toContain("Restaurants");
  });

  it("picks the active row on Enter, and follows ArrowDown", async () => {
    const { input, onPick, onClose } = open();
    await Promise.resolve();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await Promise.resolve();
    expect(onPick).toHaveBeenCalledWith(DINING);
    expect(onClose).toHaveBeenCalled();
  });

  it("closes on Escape without picking", async () => {
    const { input, onPick, onClose } = open();
    await Promise.resolve();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await Promise.resolve();
    expect(onClose).toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();
  });

  it("picks a row on mousedown", async () => {
    const { onPick } = open();
    await Promise.resolve();
    const rows = document.body.querySelectorAll<HTMLElement>(".vocab-picker-row");
    rows[2].dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    await Promise.resolve();
    expect(onPick).toHaveBeenCalledWith(RESTAURANTS);
  });

  it("says so when nothing matches", async () => {
    const { input } = open();
    await Promise.resolve();
    input.value = "zzz";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
    expect(document.body.querySelector(".vocab-picker-empty")?.textContent).toBe("No match");
    expect(document.body.querySelectorAll(".vocab-picker-row")).toHaveLength(0);
  });

  it("shows no bulk box when nothing else holds the reference", async () => {
    open();
    await Promise.resolve();
    expect(document.body.querySelector(".vocab-picker-bulk")).toBeNull();
  });

  it("keeps the bulk fix opt-in: a plain pick touches one cell", async () => {
    const onPick = vi.fn();
    const onBulk = vi.fn();
    const { input } = open({ onPick, reassign: { count: 3, onPick: onBulk } });
    await Promise.resolve();
    expect(document.body.querySelector(".vocab-picker-bulk")?.textContent).toContain("3");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await Promise.resolve();
    expect(onPick).toHaveBeenCalledWith(FOOD);
    expect(onBulk).not.toHaveBeenCalled();
  });

  it("applies to every matching row once the box is ticked", async () => {
    const onPick = vi.fn();
    const onBulk = vi.fn();
    const { input } = open({ onPick, reassign: { count: 2, onPick: onBulk } });
    await Promise.resolve();
    document.body.querySelector<HTMLInputElement>(".vocab-picker-bulk input")!.click();
    await Promise.resolve();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await Promise.resolve();
    expect(onBulk).toHaveBeenCalledWith(FOOD);
    expect(onPick).not.toHaveBeenCalled();
  });
});

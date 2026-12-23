// The tags column's presentation and its editor. A `tine.fields::` schema spells the
// column `prop:tags`, and `cellView` used to fall through to `propCellView`'s text
// branch for it: the cell printed "restaurants, work" — plain text a reader cannot
// tell from unpicked data — and carried no chip control. Double-click then dropped it
// into a `sheet-prop-input`.
import { afterEach, beforeAll, expect, it } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { resetStore } from "../document";
import { setDoc } from "../document/model";
import { cellView } from "../sheet/cellPresentation";
import { Block } from "./Block";

beforeAll(() => initParser());
afterEach(() => {
  resetStore();
  document.body.innerHTML = "";
});

const page = "Sheet";
const node = (id: string, raw: string, children: string[] = []) =>
  ({ id, raw, page, parent: null, children, collapsed: false });

function load(): void {
  setDoc({
    byId: {
      expenses: node("expenses", "Expenses\ntine.view:: table\ntine.fields:: amount=number;tags\n", ["lunch"]),
      lunch: node("lunch", "Lunch\namount:: 12.50\ntags:: restaurants, work"),
    },
    pages: [{ name: page, kind: "page", title: page, preBlock: null, roots: ["expenses"], format: "md", readOnly: false, guide: false }],
    feed: [page],
    loaded: true,
  });
}

function mountSheet() {
  const root = document.createElement("div");
  document.body.append(root);
  return { root, dispose: render(() => <Block id="expenses" />, root) };
}

const tagsCell = (root: HTMLElement) =>
  [...root.querySelectorAll(".sheet-cell")].find((el) => el.getAttribute("data-sheet-column-id") !== null
    && (el.querySelector(".sheet-cell-defer")?.textContent ?? "").includes("restaurants")
    || (el.textContent ?? "").includes("#restaurants")) as HTMLElement | undefined;

it("presents a schema's tags column as chips, not as its raw text", () => {
  const value = { raw: "restaurants, work", text: "restaurants, work", items: undefined };
  // Both spellings are the same column, and the value is a LIST split on commas.
  expect(cellView("tags", undefined, value)).toEqual({ k: "chips", values: ["#restaurants", "#work"] });
  expect(cellView("prop:tags", undefined, value)).toEqual({ k: "chips", values: ["#restaurants", "#work"] });
  // Items from a parsed reader win, and a leading `#` is not doubled.
  expect(cellView("prop:tags", undefined, { raw: "#a, b", text: "", items: ["#a", "b"] }))
    .toEqual({ k: "chips", values: ["#a", "#b"] });
  // A number column is still an ordinary value.
  expect(cellView("prop:amount", "number", { raw: "12.50", text: "12.50" })).toEqual({ k: "inline", text: "12.50" });
});

it("opens the chips editor on double-click instead of the text input", async () => {
  load();
  const { root, dispose } = mountSheet();
  try {
    const cell = tagsCell(root);
    expect(cell).toBeDefined();
    cell!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await Promise.resolve();
    expect(document.body.querySelector(".tags-editor")).not.toBeNull();
    expect(cell!.querySelector(".sheet-prop-input")).toBeNull();
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { setDoc } from "../document/model";
import { initParser } from "../render/parse";
import { formatBlockRefValue } from "../vocab/refValue";
import { hideMapHover, mapHover } from "../map/hover";
import { FieldValueView } from "./SheetFieldValue";

// ADR 0086 + a trip plan's own shape: a `ref` column is how a booking names the ACTUAL expense
// that paid for it. A value that resolves must therefore BE the link to that record — a column
// that only spells out where the expense lives is not a reference, it is a description.
const opened = vi.hoisted(() => ({ openRefTarget: vi.fn() }));
vi.mock("../blockRefActions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../blockRefActions")>()),
  openRefTarget: opened.openRefTarget,
}));
const openedPage = vi.hoisted(() => ({ openPage: vi.fn() }));
vi.mock("../router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../router")>()),
  openPage: openedPage.openPage,
}));

const ACTUAL = "2e3fb161-2ec2-419b-af18-280ba24c2ae7";

beforeAll(() => initParser());
afterEach(() => {
  opened.openRefTarget.mockClear();
  openedPage.openPage.mockClear();
  hideMapHover();
  document.body.innerHTML = "";
});

const load = (): void => {
  setDoc({
    byId: {
      [ACTUAL]: { id: ACTUAL, raw: "Paid the Mysuru hotel deposit\namount:: 2500", collapsed: false, parent: null, page: "Budget", children: [] },
    },
    pages: [
      { name: "Budget", kind: "page", title: "Budget", preBlock: null, roots: [ACTUAL], format: "md", readOnly: false, guide: false },
    ],
    feed: ["Budget"],
    loaded: true,
  });
};

const mount = (value: string, resolve: (id: string) => { kind: "resolved"; path: string } | null) => {
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => (
    <FieldValueView
      field="prop:expense"
      fieldType="ref"
      value={{ raw: value, text: value }}
      page="South India trip"
      resolveRef={resolve}
    />
  ), root);
  return { root, dispose };
};

it("makes a resolved ref cell the LINK to the block it names", () => {
  load();
  const { root, dispose } = mount(formatBlockRefValue(ACTUAL), () => ({ kind: "resolved", path: "Budget › Paid the Mysuru hotel deposit" }));
  try {
    const link = root.querySelector<HTMLElement>(".sheet-ref-link")!;
    expect(link).not.toBeNull();
    expect(link.dataset.sheetRefLink).toBe(ACTUAL);
    // The resolver's path IS the text, so the cell reads as the record it points at.
    expect(link.textContent).toBe("Budget › Paid the Mysuru hotel deposit");
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(opened.openRefTarget).toHaveBeenCalledTimes(1);
    expect(opened.openRefTarget.mock.calls[0][0]).toMatchObject({ uuid: ACTUAL, page: "Budget" });
  } finally {
    dispose();
  }
});

it("keeps an unresolved ref as the app's own live block reference, not a vocabulary link", () => {
  load();
  // No vocabulary configured, or its page is not loaded: `cellView` hands back the raw `((id))`,
  // which the renderer draws as the app's own block reference — the referenced block's own words,
  // never a path this resolver could not check.
  const { root, dispose } = mount(formatBlockRefValue(ACTUAL), () => null);
  try {
    expect(root.querySelector(".sheet-ref-link")).toBeNull();
    expect(root.querySelector(`[data-block-ref="${ACTUAL}"]`)).not.toBeNull();
    expect(root.textContent).toContain("Paid the Mysuru hotel deposit");
  } finally {
    dispose();
  }
});

it("leaves a plain text column alone", () => {
  load();
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => (
    <FieldValueView field="prop:note" fieldType="text" value={{ raw: "near the palace", text: "near the palace" }} page="South India trip" />
  ), root);
  try {
    expect(root.querySelector(".sheet-ref-link")).toBeNull();
    expect(root.textContent).toContain("near the palace");
  } finally {
    dispose();
  }
});

// ADR 0099: a column can SHOW a property of the record its value points at. The cell still IS the
// link to that record — the expense column exists to reach the expense — and what it prints is
// the amount the expense carries, not the reference.
it("shows a property of the record the cell points at, and stays the link to it", () => {
  load();
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => (
    <FieldValueView
      field="prop:expense"
      fieldType={{ shows: "number", property: "amount" }}
      value={{ raw: formatBlockRefValue(ACTUAL), text: formatBlockRefValue(ACTUAL) }}
      page="South India trip"
    />
  ), root);
  try {
    const link = root.querySelector<HTMLElement>(".sheet-ref-link")!;
    expect(link).not.toBeNull();
    expect(link.textContent).toBe("2500");
    expect(link.dataset.sheetRefLink).toBe(ACTUAL);
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(opened.openRefTarget).toHaveBeenCalledTimes(1);
    expect(opened.openRefTarget.mock.calls[0][0]).toMatchObject({ uuid: ACTUAL });
  } finally {
    dispose();
  }
});

it("draws the place a cell's PAGE names, and links to that page", () => {
  setDoc({
    byId: {
      place: { id: "place", raw: "Mysuru stay\n{{map}}", collapsed: false, parent: null, page: "Ginger Mysuru", children: [] },
    },
    pages: [
      {
        name: "Ginger Mysuru",
        kind: "page",
        title: "Ginger Mysuru",
        preBlock: "location:: 12.3045, 76.6589 @ Ginger Mysuru",
        roots: ["place"],
        format: "md",
        readOnly: false,
        guide: false,
      },
    ],
    feed: ["Ginger Mysuru"],
    loaded: true,
  });
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => (
    <FieldValueView field="prop:location" fieldType="geo" value={{ raw: "[[Ginger Mysuru]]", text: "[[Ginger Mysuru]]" }} page="South India trip" />
  ), root);
  try {
    const cell = root.querySelector<HTMLElement>(".sheet-geo-value")!;
    expect(cell).not.toBeNull();
    // The label can only come from the page the value names: the row carries no pair at all.
    expect(cell.textContent).toBe("Ginger Mysuru");
    expect(cell.classList.contains("sheet-ref-link")).toBe(true);
    expect(cell.getAttribute("data-sheet-ref-link")).toBe("Ginger Mysuru");
    // The square's trigger reads the same place, and one click follows the reference — a shift
    // click reaches the sidebar through the app's own link gesture.
    cell.dispatchEvent(new Event("pointerenter"));
    expect(mapHover()?.place).toEqual({ point: { lat: 12.3045, lng: 76.6589 }, label: "Ginger Mysuru" });
    hideMapHover();
    cell.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(openedPage.openPage).toHaveBeenCalledTimes(1);
    expect(openedPage.openPage.mock.calls[0][0]).toBe("Ginger Mysuru");
  } finally {
    dispose();
  }
});

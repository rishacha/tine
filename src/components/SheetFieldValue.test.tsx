import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { backend } from "../backend";
import { bumpGraphEpoch } from "../graphSession";
import type { RefGroup } from "../types";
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
  vi.restoreAllMocks();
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

// The trip's own shape, and the bug a person sees: the FIRST booking's expense is homed on another
// day (a journal), so its cell is the one that has to ASK. When the graph epoch moves while that
// read is in flight the answer must stay UNKNOWN — the batch evicts it and says so, and the cell
// re-asks. Publishing it as a miss instead painted the raw `((uuid))` as inert text: a block
// reference with a tooltip promising a click, and nothing on click.
it("re-asks for a reference the graph epoch retired, instead of freezing the raw uuid", async () => {
  load();
  const id = "70800000-0000-4000-8000-0000000000cc";
  const group: RefGroup = {
    page: "2026-12-29",
    kind: "journal",
    blocks: [{ id, raw: "DONE Paid the flight — BLR → IXE, IndiGo 6E-7721", collapsed: false, children: [], properties: [["amount", "4480"]] }],
  };
  let complete!: (groups: (RefGroup | null)[]) => void;
  const read = vi.spyOn(backend(), "resolveBlocks")
    .mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }))
    .mockResolvedValue([group]);
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => (
    <FieldValueView
      field="prop:expense"
      fieldType={{ shows: "number", property: "amount" }}
      value={{ raw: formatBlockRefValue(id), text: formatBlockRefValue(id) }}
      page="South India trip"
    />
  ), root);
  try {
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    bumpGraphEpoch();
    complete([group]);
    // The cell re-asks in the new epoch and shows the amount the expense carries, as the LINK to it.
    await vi.waitFor(() => expect(root.querySelector(".sheet-ref-link")?.textContent).toBe("4480"));
    const link = root.querySelector<HTMLElement>(".sheet-ref-link")!;
    expect(link.dataset.sheetRefLink).toBe(id);
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(opened.openRefTarget).toHaveBeenCalledTimes(1);
    // The cell asked again rather than keeping the retired answer (the reference renderer asks too).
    expect(read.mock.calls.length).toBeGreaterThan(1);
  } finally {
    dispose();
  }
});

// The same mechanism carries a ticket (ADR 0099): the booking names a `#ticket` block and the column
// shows that block's OWN `confirmation` — `confirmation=text:confirmation` — while the cell stays
// the link to the ticket. One reference, one hop, no second copy of the number.
it("shows a TEXT property of the record the cell names, and stays the link to it", () => {
  setDoc({
    byId: {
      ticket: { id: "ticket", raw: "PNR X8T2K\ntags:: ticket\nconfirmation:: PNR X8T2K", collapsed: false, parent: null, page: "South India trip", children: [] },
    },
    pages: [
      { name: "South India trip", kind: "page", title: "South India trip", preBlock: null, roots: ["ticket"], format: "md", readOnly: false, guide: false },
    ],
    feed: ["South India trip"],
    loaded: true,
  });
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => (
    <FieldValueView
      field="prop:confirmation"
      fieldType={{ shows: "text", property: "confirmation" }}
      value={{ raw: formatBlockRefValue("ticket"), text: formatBlockRefValue("ticket") }}
      page="South India trip"
    />
  ), root);
  try {
    const link = root.querySelector<HTMLElement>(".sheet-ref-link")!;
    expect(link).not.toBeNull();
    expect(link.textContent).toBe("PNR X8T2K");
    expect(link.dataset.sheetRefLink).toBe("ticket");
    // The tooltip names the record, never the `((uuid))` the file writes.
    expect(link.title).toBe("PNR X8T2K");
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(opened.openRefTarget).toHaveBeenCalledTimes(1);
    expect(opened.openRefTarget.mock.calls[0][0]).toMatchObject({ uuid: "ticket" });
  } finally {
    dispose();
  }
});

// A place IS a page (ADR 0098/0099): the page owns the coordinates and carries a `{{map}}` block,
// and a record names it (`location:: [[Fort Kochi]]`). The NAME is the value's own words, so the
// cell reads as the place — and is the link to that page — before the page is anywhere near the
// working set; the cell asks for the page so the square can follow its own `location::`.
it("names and follows a place page the store has not loaded, and asks for it", async () => {
  load();
  const page = {
    name: "Fort Kochi",
    kind: "page" as const,
    title: "Fort Kochi",
    id: "pages/Fort Kochi.md",
    pre_block: "icon:: 📍\ncolor:: teal\nlocation:: 9.9658, 76.2421 @ Fort Kochi",
    blocks: [{ id: "fort-map", raw: "{{map}}", collapsed: false, children: [] }],
    format: "md" as const,
  };
  const read = vi.spyOn(backend(), "getPage").mockResolvedValue(page);
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => (
    <FieldValueView field="prop:location" fieldType="geo" value={{ raw: "[[Fort Kochi]]", text: "[[Fort Kochi]]" }} page="South India trip" />
  ), root);
  try {
    // Before any read: the place's name, as the link to the page that owns it.
    const link = root.querySelector<HTMLElement>(".sheet-ref-link")!;
    expect(link.textContent).toBe("Fort Kochi");
    expect(link.dataset.sheetRefLink).toBe("Fort Kochi");
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(openedPage.openPage).toHaveBeenCalledTimes(1);
    expect(openedPage.openPage.mock.calls[0][0]).toBe("Fort Kochi");
    // The cell asked for that page, so the pair it declares arrives and the square can be drawn.
    await vi.waitFor(() => expect(read).toHaveBeenCalledWith("Fort Kochi", "page"));
    await vi.waitFor(() => expect(root.querySelector(".sheet-geo-value")).not.toBeNull());
    const cell = root.querySelector<HTMLElement>(".sheet-geo-value")!;
    cell.dispatchEvent(new Event("pointerenter"));
    expect(mapHover()?.place).toEqual({ point: { lat: 9.9658, lng: 76.2421 }, label: "Fort Kochi" });
  } finally {
    dispose();
  }
});

// A record the store does NOT hold — an expense homed on another day, a place block on a page
// nobody opened — is answered by the app's batched resolver, the same one an inline `((id))` uses
// (GH #708). The column still SHOWS the property it declares, and still IS the link to the record.
it("shows and follows the property of a record the store has not loaded", async () => {
  load();
  const id = "70800000-0000-4000-8000-0000000000aa";
  const target = { id, raw: "Paid the flight", collapsed: false, children: [], properties: [["amount", "4480"]] as [string, string][] };
  vi.spyOn(backend(), "resolveBlocks").mockResolvedValue([{ page: "2026-12-29", kind: "journal" as const, blocks: [target] }]);
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => (
    <FieldValueView
      field="prop:actual"
      fieldType={{ shows: "number", property: "amount" }}
      value={{ raw: formatBlockRefValue(id), text: formatBlockRefValue(id) }}
      page="South India trip"
    />
  ), root);
  try {
    await vi.waitFor(() => expect(root.querySelector(".sheet-ref-link")?.textContent).toBe("4480"));
    const link = root.querySelector<HTMLElement>(".sheet-ref-link")!;
    expect(link.dataset.sheetRefLink).toBe(id);
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(opened.openRefTarget).toHaveBeenCalledTimes(1);
    // The resolver's own answer for where the block lives — the answerer an inline ((id)) uses.
    expect(opened.openRefTarget.mock.calls[0][0]).toMatchObject({ uuid: id, page: "2026-12-29", pageKind: "journal" });
  } finally {
    dispose();
  }
});

it("draws the place a location BLOCK names when the store has not loaded it, and links to it", async () => {
  load();
  const id = "70800000-0000-4000-8000-0000000000bb";
  const target = { id, raw: "Ginger Mysuru", collapsed: false, children: [], properties: [["location", "12.3045, 76.6589 @ Ginger Mysuru"]] as [string, string][] };
  vi.spyOn(backend(), "resolveBlocks").mockResolvedValue([{ page: "Places", kind: "page" as const, blocks: [target] }]);
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => (
    <FieldValueView field="prop:location" fieldType="geo" value={{ raw: formatBlockRefValue(id), text: formatBlockRefValue(id) }} page="South India trip" />
  ), root);
  try {
    await vi.waitFor(() => expect(root.querySelector(".sheet-geo-value")?.textContent).toBe("Ginger Mysuru"));
    const cell = root.querySelector<HTMLElement>(".sheet-geo-value")!;
    expect(cell.classList.contains("sheet-ref-link")).toBe(true);
    // The square follows the same answer: the pair comes from the block the value names.
    cell.dispatchEvent(new Event("pointerenter"));
    expect(mapHover()?.place).toEqual({ point: { lat: 12.3045, lng: 76.6589 }, label: "Ginger Mysuru" });
    hideMapHover();
    cell.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(opened.openRefTarget).toHaveBeenCalledTimes(1);
    expect(opened.openRefTarget.mock.calls[0][0]).toMatchObject({ uuid: id, page: "Places" });
  } finally {
    dispose();
  }
});

// ONE column, and the RECORD says which kind of money it is: an expense still TODO is the plan's
// scheduled cost (quieter, with its marker), and the same column reads as the spent amount once
// that expense is DONE. No second column, no tag-specific field.
it("reads a record that is not done as the plan's estimate, and a done one as the fact", () => {
  setDoc({
    byId: {
      quote: { id: "quote", raw: "TODO Quote — the flight\namount:: 4200", collapsed: false, parent: null, page: "Budget", children: [] },
      paid: { id: "paid", raw: "DONE Paid the flight\namount:: 4480", collapsed: false, parent: null, page: "Budget", children: [] },
    },
    pages: [
      { name: "Budget", kind: "page", title: "Budget", preBlock: null, roots: ["quote", "paid"], format: "md", readOnly: false, guide: false },
    ],
    feed: ["Budget"],
    loaded: true,
  });
  const draw = (id: string) => {
    const root = document.createElement("div");
    document.body.append(root);
    const dispose = render(() => (
      <FieldValueView field="prop:expense" fieldType={{ shows: "number", property: "amount" }} value={{ raw: formatBlockRefValue(id), text: formatBlockRefValue(id) }} page="South India trip" />
    ), root);
    return { root, dispose };
  };
  const scheduled = draw("quote");
  try {
    const link = scheduled.root.querySelector<HTMLElement>(".sheet-ref-link")!;
    expect(link.textContent).toBe("TODO4200");
    expect(link.classList.contains("sheet-ref-estimate")).toBe(true);
    expect(link.querySelector(".block-marker.marker-todo")).not.toBeNull();
  } finally {
    scheduled.dispose();
  }
  const spent = draw("paid");
  try {
    const link = spent.root.querySelector<HTMLElement>(".sheet-ref-link")!;
    expect(link.textContent).toBe("DONE4480");
    expect(link.classList.contains("sheet-ref-estimate")).toBe(false);
    expect(link.querySelector(".block-marker.marker-done")).not.toBeNull();
  } finally {
    spent.dispose();
  }
});

// The balance: the cell is a HYPERLINK (it follows the reference on a click, and it wears the
// app's link colour) while the editor keeps its own gesture — a double click still reaches the
// cell, which is what opens the picker.
it("balances the link with the editor: a click follows, a double click still reaches the cell", () => {
  load();
  const root = document.createElement("div");
  document.body.append(root);
  let reached = 0;
  const dispose = render(() => (
    <div onClick={() => { reached += 1; }} onDblClick={() => { reached += 1; }}>
      <FieldValueView
        field="prop:expense"
        fieldType={{ shows: "number", property: "amount" }}
        value={{ raw: formatBlockRefValue(ACTUAL), text: formatBlockRefValue(ACTUAL) }}
        page="South India trip"
      />
    </div>
  ), root);
  try {
    const link = root.querySelector<HTMLElement>(".sheet-ref-link")!;
    expect(link.textContent).toBe("2500");
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(opened.openRefTarget).toHaveBeenCalledTimes(1);
    expect(reached).toBe(0); // the cell's own click never runs: the value IS the link
    link.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    expect(reached).toBe(1); // and the editor's gesture is still the cell's
  } finally {
    dispose();
  }
});

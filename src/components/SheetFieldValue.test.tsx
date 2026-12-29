import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { setDoc } from "../document/model";
import { initParser } from "../render/parse";
import { formatBlockRefValue } from "../vocab/refValue";
import { FieldValueView } from "./SheetFieldValue";

// ADR 0086 + a trip plan's own shape: a `ref` column is how a booking names the ACTUAL expense
// that paid for it. A value that resolves must therefore BE the link to that record — a column
// that only spells out where the expense lives is not a reference, it is a description.
const opened = vi.hoisted(() => ({ openRefTarget: vi.fn() }));
vi.mock("../blockRefActions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../blockRefActions")>()),
  openRefTarget: opened.openRefTarget,
}));

const ACTUAL = "2e3fb161-2ec2-419b-af18-280ba24c2ae7";

beforeAll(() => initParser());
afterEach(() => {
  opened.openRefTarget.mockClear();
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

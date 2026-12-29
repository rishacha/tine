import { beforeAll, describe, expect, it } from "vitest";
import { setDoc } from "../document/model";
import { initParser } from "../render/parse";
import type { FieldType } from "./config";
import {
  blockRefIdOf,
  pageNameOf,
  readDtoPlace,
  readDtoProperty,
  readTargetPlace,
  refTargetOf,
  shownValue,
} from "./shown";

// ADR 0099: a column can SHOW a property of the record its value points at — one hop, read from
// the store a surface already has loaded. This is deliberately not ADR 0084's `lookup`, which
// resolves through the query engine over a collection.
const EXPENSE = "6650b2a4-0000-4000-8000-00000000000e";
const PLACE = "6650b2a4-0000-4000-8000-00000000000f";
const MISSING = "6650b2a4-0000-4000-8000-0000000000ff";
const NUMBER_AMOUNT: FieldType = { shows: "number", property: "amount" };
const value = (text: string) => ({ text, raw: text });

beforeAll(() => initParser());

const load = (): void => {
  setDoc({
    byId: {
      [EXPENSE]: { id: EXPENSE, raw: "Paid the deposit\namount:: 2500\npaid:: true", collapsed: false, parent: null, page: "Budget", children: [] },
      [PLACE]: { id: PLACE, raw: "A place\nlocation:: 13.1986, 77.7066 @ Kempegowda T1", collapsed: false, parent: null, page: "Places", children: [] },
    },
    pages: [
      { name: "Budget", kind: "page", title: "Budget", preBlock: null, roots: [EXPENSE], format: "md", readOnly: false, guide: false },
      { name: "Places", kind: "page", title: "Places", preBlock: null, roots: [PLACE], format: "md", readOnly: false, guide: false },
      // A place PAGE: its own header names the coordinates, which is the page a booking's
      // `location` can point at instead of retyping a pair (ADR 0099).
      {
        name: "Ginger Mysuru",
        kind: "page",
        title: "Ginger Mysuru",
        preBlock: "location:: 12.3045, 76.6589 @ Ginger Mysuru\ncolor:: teal",
        roots: [],
        format: "md",
        readOnly: false,
        guide: false,
      },
    ],
    feed: ["Budget", "Places"],
    loaded: true,
  });
};

describe("shownValue — a column that shows a property of the record it points at", () => {
  it("reads a block's own property, and a page's own for a page link", () => {
    load();
    expect(shownValue(NUMBER_AMOUNT, value(`((${EXPENSE}))`))).toEqual({ text: "2500", raw: "2500" });
    expect(shownValue({ shows: "text", property: "color" }, value("[[Ginger Mysuru]]"))).toEqual({ text: "teal", raw: "teal" });
  });

  it("keeps the reference when the record declares no such property, so the cell still links", () => {
    load();
    expect(shownValue(NUMBER_AMOUNT, value(`((${PLACE}))`))).toEqual(value(`((${PLACE}))`));
  });

  it("reads a PLACE through the key contract, from a block or from a page", () => {
    load();
    expect(shownValue("geo", value(`((${PLACE}))`))).toEqual(value("13.1986, 77.7066 @ Kempegowda T1"));
    expect(shownValue("geo", value("[[Ginger Mysuru]]"))).toEqual(value("12.3045, 76.6589 @ Ginger Mysuru"));
  });

  it("leaves a value that points at nothing, or a type with nothing to read, exactly as it was", () => {
    load();
    expect(shownValue("geo", value("12.9716, 77.5946"))).toEqual(value("12.9716, 77.5946"));
    expect(shownValue(NUMBER_AMOUNT, value(`((${MISSING}))`))).toEqual(value(`((${MISSING}))`));
    expect(shownValue("text", value(`((${EXPENSE}))`))).toEqual(value(`((${EXPENSE}))`));
    expect(shownValue(NUMBER_AMOUNT, null)).toBeNull();
  });

  it("names the target it can see, and none it cannot", () => {
    load();
    expect(refTargetOf(`((${EXPENSE}))`)).toEqual({ kind: "block", id: EXPENSE });
    expect(refTargetOf("[[Ginger Mysuru]]")).toEqual({ kind: "page", page: "Ginger Mysuru" });
    expect(refTargetOf(`((${MISSING}))`)).toBeNull();
    expect(refTargetOf("[[Nowhere At All]]")).toBeNull();
    expect(refTargetOf("12.9716, 77.5946")).toBeNull();
  });

  it("reads a target's place, and says so when it has none", () => {
    load();
    expect(readTargetPlace({ kind: "block", id: PLACE })?.place.point).toEqual({ lat: 13.1986, lng: 77.7066 });
    expect(readTargetPlace({ kind: "page", page: "Ginger Mysuru" })?.place.label).toBe("Ginger Mysuru");
    expect(readTargetPlace({ kind: "block", id: EXPENSE })).toBeNull();
  });
});

// A target OUTSIDE the working set (an expense homed on another day, a place page a reader has not
// opened) is answered by the app's batched resolver; its DTO carries the same properties the store
// would, so the cell can still SHOW the value and LINK to the record (ADR 0099).
describe("shownValue — the same one-hop read for a target the store does not hold", () => {
  const dto = { raw: "Paid the flight", properties: [["amount", "4480"]] as [string, string][] };
  const PLACE_DTO = { raw: "A place", properties: [["location", "12.3045, 76.6589 @ Ginger Mysuru"]] as [string, string][] };

  it("reads one property of a DTO, case-insensitively, and treats a blank as absent", () => {
    load();
    expect(readDtoProperty(dto, "amount")).toEqual({ text: "4480", raw: "4480" });
    expect(readDtoProperty(dto, "AMOUNT")).toEqual({ text: "4480", raw: "4480" });
    expect(readDtoProperty(dto, "note")).toBeNull();
    expect(readDtoProperty({ properties: [["amount", "   "]] }, "amount")).toBeNull();
    expect(readDtoProperty(undefined, "amount")).toBeNull();
  });

  it("reads a DTO's place through the key contract, never by guessing", () => {
    expect(readDtoPlace(PLACE_DTO)?.place.point).toEqual({ lat: 12.3045, lng: 76.6589 });
    expect(readDtoPlace(PLACE_DTO)?.place.label).toBe("Ginger Mysuru");
    expect(readDtoPlace({ properties: [["location", "near the palace"]] })).toBeNull();
  });

  it("shows the record's property when the value names a block this store cannot see", () => {
    load();
    expect(shownValue(NUMBER_AMOUNT, value(`((${MISSING}))`), dto)).toEqual({ text: "4480", raw: "4480" });
    expect(shownValue("geo", value(`((${MISSING}))`), PLACE_DTO)).toEqual({ text: "12.3045, 76.6589 @ Ginger Mysuru", raw: "12.3045, 76.6589 @ Ginger Mysuru" });
    // No answer yet, and a value that names nobody: the reference the file writes, never a guess.
    expect(shownValue(NUMBER_AMOUNT, value(`((${MISSING}))`))).toEqual(value(`((${MISSING}))`));
    expect(shownValue("geo", value("12.9716, 77.5946"), dto)).toEqual(value("12.9716, 77.5946"));
    expect(shownValue(NUMBER_AMOUNT, value("plain text"), dto)).toEqual(value("plain text"));
  });

  it("names what a value points at without asking the store", () => {
    expect(blockRefIdOf(`((${MISSING}))`)).toBe(MISSING);
    expect(blockRefIdOf("[[Ginger Mysuru]]")).toBeNull();
    expect(blockRefIdOf("12.9716, 77.5946")).toBeNull();
    expect(pageNameOf("[[Ginger Mysuru]]")).toBe("Ginger Mysuru");
    expect(pageNameOf("((x))")).toBeNull();
  });
});

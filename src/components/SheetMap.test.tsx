import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { SheetMap } from "./SheetMap";
import * as refActions from "../blockRefActions";
import { initParser } from "../render/parse";
import { blockProperty, childIds, resetStore } from "../document";
import { setDoc, type FeedPage, type Node as StoreNode } from "../document/model";

// ADR 0102: a `tine.view:: map` sheet view draws one pin per child that names a place — following a
// child's `location::` to the place PAGE it names — opens the record a pin belongs to, and (on a
// writable page) marks a chosen place by writing a child's `location::`.

const saveFixture = vi.hoisted(() => ({ actual: null as Record<string, unknown> | null, markDirty: vi.fn(), persistTransfer: vi.fn(async () => true) }));
vi.mock("../document/host/wiring", () => new Proxy({}, {
  get: (_target, key) => key === "then" ? undefined : key === "markDirty" ? saveFixture.markDirty
    : key === "persistTransfer" ? saveFixture.persistTransfer : saveFixture.actual?.[key as string],
  has: () => true,
}));

beforeAll(async () => {
  saveFixture.actual = await vi.importActual("../document/host/wiring");
  await initParser();
});

afterEach(() => {
  vi.restoreAllMocks();
  resetStore();
  document.body.innerHTML = "";
});

function mount(node: () => unknown): { root: HTMLDivElement; dispose: () => void } {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const dispose = render(node as never, root);
  return { root, dispose };
}

function pointer(type: string, x: number, y: number, pointerId = 1): Event {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  return event;
}

function page(name: string, roots: string[], preBlock: string | null = null, readOnly = false): FeedPage {
  return { name, kind: "page", title: name, preBlock, roots, format: "md", readOnly, guide: false };
}

function node(id: string, raw: string, parent: string | null, pageName: string, children: string[] = []): StoreNode {
  return { id, raw, collapsed: false, parent, page: pageName, children };
}

/** A trip map: one booking with a bare pair, one naming a place PAGE, and one with no place. */
function loadTrip(readOnly = false) {
  setDoc({
    byId: {
      map: node("map", "Trip map\ntine.view:: map", null, "Trip", ["flight", "hotel", "note"]),
      flight: node("flight", "BLR → IXE\nlocation:: 13.1989, 77.7068", "map", "Trip"),
      hotel: node("hotel", "Fort Kochi homestay\nlocation:: [[Fort Kochi]]", "map", "Trip"),
      note: node("note", "Pack light", "map", "Trip"),
      kochi: node("kochi", "The one by the sea\n{{map}}", null, "Fort Kochi"),
    },
    pages: [
      page("Trip", ["map"], null, readOnly),
      page("Fort Kochi", ["kochi"], "icon:: 🏝️\nlocation:: 9.9312, 76.2673 @ Fort Kochi"),
    ],
    feed: ["Trip", "Fort Kochi"],
    loaded: true,
  });
}

describe("the map sheet view", () => {
  it("draws one pin per child that names a place, following a place page", () => {
    loadTrip();
    const { root, dispose } = mount(() => <SheetMap ownerId="map" />);
    try {
      const pins = root.querySelectorAll<HTMLElement>("[data-map-pin]");
      expect([...pins].map((p) => p.dataset.mapPinId).sort()).toEqual(["flight", "hotel"]);
      // The hotel's pin names the booking, and the place page it points at is the detail.
      const hotel = root.querySelector<HTMLElement>('[data-map-pin-id="hotel"]')!;
      expect(hotel.getAttribute("title")).toContain("Fort Kochi homestay");
    } finally {
      dispose();
    }
  });

  it("opens the record a pin belongs to", () => {
    loadTrip();
    const open = vi.spyOn(refActions, "openRefTarget").mockImplementation(() => {});
    const { root, dispose } = mount(() => <SheetMap ownerId="map" />);
    try {
      root.querySelector<HTMLElement>('[data-map-pin-id="flight"]')!.click();
      expect(open).toHaveBeenCalledTimes(1);
      expect(open.mock.calls[0][0]).toMatchObject({ uuid: "flight" });
    } finally {
      dispose();
    }
  });

  it("marks a chosen place by writing a child's location", () => {
    loadTrip();
    const { root, dispose } = mount(() => <SheetMap ownerId="map" />);
    try {
      const before = childIds("map").length;
      const surface = root.querySelector<HTMLElement>(".map-view-surface")!;
      surface.dispatchEvent(pointer("pointerdown", 320, 210));
      surface.dispatchEvent(pointer("pointerup", 320, 210));
      const after = childIds("map");
      expect(after.length).toBe(before + 1);
      const added = after[after.length - 1];
      expect(blockProperty(added, "location")).toMatch(/^-?\d+\.\d{5}, -?\d+\.\d{5}$/);
    } finally {
      dispose();
    }
  });

  it("marks nothing on a read-only page", () => {
    loadTrip(true);
    const { root, dispose } = mount(() => <SheetMap ownerId="map" />);
    try {
      const before = childIds("map").length;
      const surface = root.querySelector<HTMLElement>(".map-view-surface")!;
      surface.dispatchEvent(pointer("pointerdown", 320, 210));
      surface.dispatchEvent(pointer("pointerup", 320, 210));
      expect(childIds("map").length).toBe(before);
    } finally {
      dispose();
    }
  });
});

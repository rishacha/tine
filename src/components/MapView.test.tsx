import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { fitView } from "../map/viewport";
import { MapView, type MapPin } from "./MapView";

// ADR 0102: the map view is a pane of tiles with one clickable marker per place, a search box, and
// a click-to-mark. It must never lie: tiles that do not arrive state the place and the way out, and
// a pan is not a pick.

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

const BENGALURU = { lat: 12.9716, lng: 77.5946 };
const MYSURU = { lat: 12.3045, lng: 76.6589 };

/** jsdom has no layout, so a pane's measured size is stubbed where a test needs one. */
const PANE_W = 900;
const PANE_H = 418;
function stubPaneSize(): void {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(PANE_W);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(PANE_H);
}

/** Let the search's own microtask chain settle (fetch → json → set). */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("the map view", () => {
  it("draws the tiles and one clickable marker per place", () => {
    const pins: MapPin[] = [
      { id: "b1", point: BENGALURU, label: "Bengaluru" },
      { id: "b2", point: MYSURU, label: "Mysuru" },
    ];
    const { root, dispose } = mount(() => <MapView pins={pins} center={BENGALURU} zoom={9} />);
    try {
      expect(root.querySelectorAll("img.map-view-tile").length).toBeGreaterThan(0);
      const markers = root.querySelectorAll<HTMLElement>("[data-map-pin]");
      expect(markers.length).toBe(2);
      expect([...markers].map((m) => m.dataset.mapPinId).sort()).toEqual(["b1", "b2"]);
    } finally {
      dispose();
    }
  });

  it("sizes the pane from CSS or an explicit height, never from its own measurement", async () => {
    // The shipped bug: `* { box-sizing: border-box }` plus the pane's 1px border made the measured
    // content box 2px shorter than the element, so writing the measurement back shrank the pane
    // 2px per frame and re-fired the observer forever — the app logged 1,664 uncaught
    // "ResizeObserver loop" errors. The pane must never adopt a measured height.
    const fired: { cb: (() => void) | null } = { cb: null };
    class FakeResizeObserver {
      constructor(cb: () => void) { fired.cb = cb; }
      observe(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    const { root, dispose } = mount(() => <MapView center={BENGALURU} />);
    try {
      const pane = root.querySelector<HTMLElement>(".map-view")!;
      expect(pane.style.height).toBe("");
      // Fire the observer a few times: still no inline height, whatever was measured.
      for (let i = 0; i < 3; i += 1) {
        fired.cb?.();
        await Promise.resolve();
      }
      expect(pane.style.height).toBe("");
    } finally {
      dispose();
    }
  });

  it("takes an explicit height as the pane's own size", () => {
    const { root, dispose } = mount(() => <MapView center={BENGALURU} height={300} />);
    try {
      const pane = root.querySelector<HTMLElement>(".map-view")!;
      expect(pane.style.getPropertyValue("--map-height")).toBe("300px");
    } finally {
      dispose();
    }
  });

  it("reuses the same tile elements when the view pans (no per-frame reload)", () => {
    stubPaneSize();
    const { root, dispose } = mount(() => <MapView center={BENGALURU} zoom={11} />);
    try {
      const before = [...root.querySelectorAll<HTMLImageElement>("img.map-view-tile")];
      expect(before.length).toBeGreaterThan(0);
      const surface = root.querySelector<HTMLElement>(".map-view-surface")!;
      surface.dispatchEvent(pointer("pointerdown", 300, 200));
      surface.dispatchEvent(pointer("pointermove", 340, 200)); // a small pan: most tiles remain
      surface.dispatchEvent(pointer("pointerup", 340, 200));
      const after = [...root.querySelectorAll<HTMLImageElement>("img.map-view-tile")];
      // The tiles that are still on screen are the SAME nodes: feeding `<For>` fresh objects each
      // frame would have destroyed and reloaded every one of them.
      expect(after.some((img) => before.includes(img))).toBe(true);
    } finally {
      dispose();
    }
  });

  it("frames every pin at the pane's REAL size, not the pre-measurement fallback", () => {
    stubPaneSize();
    const points = [{ lat: 12, lng: 70 }, { lat: 12, lng: 76.41 }];
    const { root, dispose } = mount(() => <MapView pins={points.map((point, i) => ({ id: `p${i}`, point }))} />);
    try {
      const src = root.querySelector<HTMLImageElement>("img.map-view-tile")!.src;
      const zoom = Number(/tile\.openstreetmap\.org\/(\d+)\//.exec(src)![1]);
      const real = fitView(points, PANE_W, PANE_H)!.zoom;
      expect(zoom).toBe(real);
      // …and the fallback pane would have framed it differently, so this is not vacuous.
      expect(fitView(points, 640, 420)!.zoom).not.toBe(real);
    } finally {
      dispose();
    }
  });

  it("pans when a drag starts on a pin, instead of opening the record", () => {
    stubPaneSize();
    const opened: string[] = [];
    const pin = { id: "p", point: BENGALURU, label: "Bengaluru" };
    const { root, dispose } = mount(() => <MapView pins={[pin]} center={BENGALURU} zoom={12} onOpen={(p) => opened.push(p.id)} />);
    try {
      const marker = root.querySelector<HTMLElement>("[data-map-pin]")!;
      const leftBefore = marker.style.left;
      marker.dispatchEvent(pointer("pointerdown", 300, 200));
      root.querySelector<HTMLElement>(".map-view-surface")!.dispatchEvent(pointer("pointermove", 400, 200));
      root.querySelector<HTMLElement>(".map-view-surface")!.dispatchEvent(pointer("pointerup", 400, 200));
      expect(opened).toEqual([]);
      // The map moved: the pin is no longer where it was.
      expect(root.querySelector<HTMLElement>("[data-map-pin]")!.style.left).not.toBe(leftBefore);
    } finally {
      dispose();
    }
  });

  it("opens the record a marker belongs to on click", () => {
    const opened: MapPin[] = [];
    const pin: MapPin = { id: "b1", point: BENGALURU, label: "Bengaluru" };
    const { root, dispose } = mount(() => <MapView pins={[pin]} center={BENGALURU} onOpen={(p) => opened.push(p)} />);
    try {
      root.querySelector<HTMLElement>("[data-map-pin]")!.click();
      expect(opened.map((p) => p.id)).toEqual(["b1"]);
    } finally {
      dispose();
    }
  });

  it("states the place and the way out when the tiles cannot be fetched", async () => {
    const { root, dispose } = mount(() => <MapView center={BENGALURU} zoom={12} />);
    try {
      const tile = root.querySelector<HTMLImageElement>("img.map-view-tile")!;
      tile.dispatchEvent(new Event("error"));
      await Promise.resolve();
      const fallback = root.querySelector<HTMLAnchorElement>(".map-view-fallback")!;
      expect(fallback.textContent).toContain("12.97160, 77.59460");
      expect(fallback.getAttribute("href")).toContain("openstreetmap.org");
    } finally {
      dispose();
    }
  });

  it("reports the place under a click when pickable", () => {
    const picked: { lat: number; lng: number }[] = [];
    const { root, dispose } = mount(() => (
      <MapView center={BENGALURU} zoom={12} pickable onPick={(point) => picked.push(point)} />
    ));
    try {
      const surface = root.querySelector<HTMLElement>(".map-view-surface")!;
      // The pane is 640×420 by default, so (320, 210) is its exact centre — the centre place.
      surface.dispatchEvent(pointer("pointerdown", 320, 210));
      surface.dispatchEvent(pointer("pointerup", 320, 210));
      expect(picked).toHaveLength(1);
      expect(picked[0].lat).toBeCloseTo(BENGALURU.lat, 4);
      expect(picked[0].lng).toBeCloseTo(BENGALURU.lng, 4);
    } finally {
      dispose();
    }
  });

  it("treats a drag as a pan, never as a pick", () => {
    const picked: unknown[] = [];
    const { root, dispose } = mount(() => (
      <MapView center={BENGALURU} zoom={12} pickable onPick={(point) => picked.push(point)} />
    ));
    try {
      const surface = root.querySelector<HTMLElement>(".map-view-surface")!;
      surface.dispatchEvent(pointer("pointerdown", 320, 210));
      surface.dispatchEvent(pointer("pointermove", 460, 210));
      surface.dispatchEvent(pointer("pointerup", 460, 210));
      expect(picked).toHaveLength(0);
    } finally {
      dispose();
    }
  });

  it("searches for a place and marks it when a result is picked", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => [{ lat: "12.3052", lon: "76.6552", name: "Mysore Palace", display_name: "Mysore Palace, Mysuru" }],
    })));
    const picked: { lat: number; lng: number; label?: string }[] = [];
    const { root, dispose } = mount(() => (
      <MapView center={BENGALURU} searchable pickable onPick={(point, label) => picked.push({ ...point, label })} />
    ));
    try {
      const input = root.querySelector<HTMLInputElement>(".map-view-search-input")!;
      input.value = "Mysore Palace";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      root.querySelector<HTMLFormElement>(".map-view-search-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await flush();
      const result = root.querySelector<HTMLButtonElement>(".map-view-result")!;
      expect(result.textContent).toContain("Mysore Palace");
      result.click();
      expect(picked).toHaveLength(1);
      expect(picked[0].label).toBe("Mysore Palace");
      expect(picked[0].lat).toBeCloseTo(12.3052, 4);
    } finally {
      dispose();
    }
  });

  it("says a search failed rather than showing an empty list", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })));
    const { root, dispose } = mount(() => <MapView center={BENGALURU} searchable />);
    try {
      const input = root.querySelector<HTMLInputElement>(".map-view-search-input")!;
      input.value = "Nowhere";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      root.querySelector<HTMLFormElement>(".map-view-search-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await flush();
      expect(root.querySelector(".map-view-search-error")).not.toBeNull();
    } finally {
      dispose();
    }
  });
});

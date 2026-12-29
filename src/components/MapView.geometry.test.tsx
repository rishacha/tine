import { afterEach, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { projectPoint, unprojectPoint, type GeoPoint } from "../map/geo";
import { MapView } from "./MapView";

// A pin, the tile mosaic it sits on, and the coordinate a click returns must all agree on ONE
// world-pixel origin. jsdom has no layout, so the pane's measured size is stubbed to a realistic
// value; the invariant is then read straight out of the rendered inline styles and tile URLs.

const PANE_W = 876;
const PANE_H = 418;
const ZOOM = 8;
const TILE_PX = 256;
const KOZHIKODE: GeoPoint = { lat: 11.2588, lng: 75.7804 };
const KOCHI_AIRPORT: GeoPoint = { lat: 10.152, lng: 76.4019 };

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

function stubPaneSize(): void {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(PANE_W);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(PANE_H);
}

/** The world-pixel origin the tile mosaic is drawn from, recovered from the DOM alone: each tile
 *  names its own z/x/y, and its inline left/top says where that tile was placed. */
function mosaicOrigin(root: HTMLElement): { x: number; y: number } {
  const img = root.querySelector<HTMLImageElement>("img.map-view-tile")!;
  const match = /\/\d+\/(\d+)\/(\d+)\.png/.exec(img.src)!;
  return {
    x: Number(match[1]) * TILE_PX - Number.parseFloat(img.style.left),
    y: Number(match[2]) * TILE_PX - Number.parseFloat(img.style.top),
  };
}

function pointer(type: string, x: number, y: number): Event {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
  Object.defineProperty(event, "pointerId", { value: 1 });
  return event;
}

function mount(node: () => unknown): { root: HTMLDivElement; dispose: () => void } {
  const root = document.createElement("div");
  document.body.appendChild(root);
  return { root, dispose: render(node as never, root) };
}

it("draws a pin on the same world pixel the tiles draw for its place", () => {
  stubPaneSize();
  const { root, dispose } = mount(() => (
    <MapView pins={[{ id: "kochi", point: KOCHI_AIRPORT, label: "Kochi" }]} center={KOZHIKODE} zoom={ZOOM} />
  ));
  try {
    const origin = mosaicOrigin(root);
    const pin = root.querySelector<HTMLElement>("[data-map-pin]")!;
    const projected = projectPoint(KOCHI_AIRPORT, ZOOM);
    expect(Number.parseFloat(pin.style.left)).toBeCloseTo(projected.x - origin.x, 3);
    expect(Number.parseFloat(pin.style.top)).toBeCloseTo(projected.y - origin.y, 3);
  } finally {
    dispose();
  }
});

it("returns the coordinate of the place the tiles draw under the click", () => {
  stubPaneSize();
  const picked: GeoPoint[] = [];
  const { root, dispose } = mount(() => (
    <MapView center={KOZHIKODE} zoom={ZOOM} pickable onPick={(point) => picked.push(point)} />
  ));
  try {
    const origin = mosaicOrigin(root);
    const surface = root.querySelector<HTMLElement>(".map-view-surface")!;
    // Click a pixel the tiles cover, and ask what world pixel that is — independently.
    const at = { left: 300, top: 160 };
    surface.dispatchEvent(pointer("pointerdown", at.left, at.top));
    surface.dispatchEvent(pointer("pointerup", at.left, at.top));
    expect(picked).toHaveLength(1);
    const truth = unprojectPoint(origin.x + at.left, origin.y + at.top, ZOOM);
    expect(picked[0].lat).toBeCloseTo(truth.lat, 4);
    expect(picked[0].lng).toBeCloseTo(truth.lng, 4);
    // And the pin it just marked is drawn back over that same pixel.
    const marker = root.querySelector<HTMLElement>("[data-map-candidate]")!;
    expect(Number.parseFloat(marker.style.left)).toBeCloseTo(at.left, 3);
    expect(Number.parseFloat(marker.style.top)).toBeCloseTo(at.top, 3);
  } finally {
    dispose();
  }
});

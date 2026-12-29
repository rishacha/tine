import { describe, expect, it } from "vitest";
import { TILE_PX, projectPoint, tileRect, tileSquare, unprojectPoint } from "./geo";
import { MAX_ZOOM, MIN_ZOOM, VIEW_ZOOM, boundsOf, clampViewZoom, fitView, pointAtOffset, screenOffset } from "./viewport";

// ADR 0102: a map VIEW is many places in one pane of pixels. Everything a pane needs to place a
// pin, follow a drag, or frame a whole set is arithmetic over `map/geo.ts`'s one projection — and
// the projection and its inverse must agree, or a pin would drift from its place.

describe("the projection and its inverse", () => {
  it("round-trips a place through world pixels", () => {
    for (const point of [
      { lat: 12.9716, lng: 77.5946 },
      { lat: -33.8688, lng: 151.2093 },
      { lat: 0, lng: 0 },
      { lat: 51.5074, lng: -0.1278 },
    ]) {
      for (const zoom of [0, 4, 11, 19]) {
        const { x, y } = projectPoint(point, zoom);
        const back = unprojectPoint(x, y, zoom);
        expect(back.lat).toBeCloseTo(point.lat, 6);
        expect(back.lng).toBeCloseTo(point.lng, 6);
      }
    }
  });

  it("puts longitude 0 at the world's midpoint and latitude 0 at its middle row", () => {
    const { x, y } = projectPoint({ lat: 0, lng: 0 }, 1);
    expect(x).toBeCloseTo((2 ** 1 * TILE_PX) / 2, 6);
    expect(y).toBeCloseTo((2 ** 1 * TILE_PX) / 2, 6);
  });

  it("clamps a latitude past Mercator's limit instead of returning NaN", () => {
    const north = unprojectPoint(0, -1e9, 5);
    expect(Number.isFinite(north.lat)).toBe(true);
    expect(north.lat).toBeLessThanOrEqual(85.0512);
    const south = unprojectPoint(0, 1e9, 5);
    expect(south.lat).toBeGreaterThanOrEqual(-85.0512);
  });

  it("wraps a longitude dragged past the antimeridian back into range", () => {
    const world = 2 ** 3 * TILE_PX;
    // A quarter-world past the right edge is longitude 270°, which wraps to −90°.
    const wrapped = unprojectPoint(world * 1.25, world / 2, 3);
    expect(wrapped.lng).toBeGreaterThanOrEqual(-180);
    expect(wrapped.lng).toBeLessThanOrEqual(180);
    expect(wrapped.lng).toBeCloseTo(-90, 6);
  });
});

describe("a rectangular viewport", () => {
  const point = { lat: 12.9716, lng: 77.5946 };

  it("centres the point and keeps width and height independent", () => {
    const plan = tileRect(point, 800, 400, 11);
    expect(plan.zoom).toBe(11);
    expect(plan.width).toBe(800);
    expect(plan.height).toBe(400);
    expect(plan.marker).toEqual({ left: 400, top: 200 });
    expect(plan.tiles.length).toBeGreaterThan(0);
  });

  it("agrees with the square for a square request", () => {
    const square = tileSquare(point, 256, 14);
    const rect = tileRect(point, 256, 256, 14);
    expect(rect.tiles).toEqual(square.tiles);
    expect(rect.marker).toEqual(square.marker);
  });
});

describe("placing and reading pixels in a pane", () => {
  const center = { lat: 12.9716, lng: 77.5946 };

  it("puts the centre place at the pane's own centre", () => {
    const offset = screenOffset(center, center, 11, 800, 400);
    expect(offset.left).toBeCloseTo(400, 6);
    expect(offset.top).toBeCloseTo(200, 6);
  });

  it("reads back the place under a pixel — the inverse of screenOffset", () => {
    const width = 800;
    const height = 400;
    for (const offset of [{ left: 400, top: 200 }, { left: 120, top: 340 }, { left: 640, top: 60 }]) {
      const place = pointAtOffset(center, offset, 12, width, height);
      const back = screenOffset(center, place, 12, width, height);
      expect(back.left).toBeCloseTo(offset.left, 4);
      expect(back.top).toBeCloseTo(offset.top, 4);
    }
  });

  it("places a nearby point to the side the projection says", () => {
    const east = screenOffset(center, { lat: center.lat, lng: center.lng + 0.1 }, 12, 800, 400);
    expect(east.left).toBeGreaterThan(400);
    expect(east.top).toBeCloseTo(200, 6);
    const north = screenOffset(center, { lat: center.lat + 0.1, lng: center.lng }, 12, 800, 400);
    expect(north.top).toBeLessThan(200);
  });
});

describe("framing a whole set of places", () => {
  it("has no box and no view for no places", () => {
    expect(boundsOf([])).toBeNull();
    expect(fitView([], 800, 400)).toBeNull();
  });

  it("opens a single place at the city zoom", () => {
    const fit = fitView([{ lat: 12.9716, lng: 77.5946 }], 800, 400);
    expect(fit).not.toBeNull();
    expect(fit!.zoom).toBe(VIEW_ZOOM);
    expect(fit!.center.lat).toBeCloseTo(12.9716, 4);
  });

  it("chooses a zoom where every point fits inside the pane", () => {
    const points = [
      { lat: 12.9716, lng: 77.5946 },
      { lat: 12.3045, lng: 76.6589 },
      { lat: 9.9312, lng: 76.2673 },
    ];
    const width = 800;
    const height = 400;
    const fit = fitView(points, width, height)!;
    for (const point of points) {
      const offset = screenOffset(fit.center, point, fit.zoom, width, height);
      expect(offset.left).toBeGreaterThanOrEqual(0);
      expect(offset.left).toBeLessThanOrEqual(width);
      expect(offset.top).toBeGreaterThanOrEqual(0);
      expect(offset.top).toBeLessThanOrEqual(height);
    }
  });

  it("clamps zoom into the pane's range", () => {
    expect(clampViewZoom(-5)).toBe(MIN_ZOOM);
    expect(clampViewZoom(999)).toBe(MAX_ZOOM);
    expect(clampViewZoom(NaN)).toBe(VIEW_ZOOM);
    expect(clampViewZoom(11.4)).toBe(11);
  });

  it("computes a box around every point", () => {
    const box = boundsOf([{ lat: 1, lng: 2 }, { lat: 5, lng: -3 }, { lat: 0, lng: 8 }])!;
    expect(box).toEqual({ north: 5, south: 0, east: 8, west: -3 });
  });
});

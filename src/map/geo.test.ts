import { describe, expect, it } from "vitest";
import { TILE_PX, formatGeoPoint, osmPageUrl, parseGeoPoint, parseGeoValue, tileSquare, tileUrl } from "./geo";

// ADR 0098: a place is a `location::` value, and this is the one reader of it. A value
// that is not two numbers within the Earth's tile range is NOT a place — the map square
// must never be drawn for a guess.
describe("a place value", () => {
  it("reads the pair as a map service writes it, with either separator", () => {
    expect(parseGeoPoint("12.9716, 77.5946")).toEqual({ lat: 12.9716, lng: 77.5946 });
    expect(parseGeoPoint("12.9716,77.5946")).toEqual({ lat: 12.9716, lng: 77.5946 });
    expect(parseGeoPoint("12.9716 77.5946")).toEqual({ lat: 12.9716, lng: 77.5946 });
    expect(parseGeoPoint("12.9716; 77.5946")).toEqual({ lat: 12.9716, lng: 77.5946 });
    expect(parseGeoPoint("[12.9716, 77.5946]")).toEqual({ lat: 12.9716, lng: 77.5946 });
    expect(parseGeoPoint(" (12.9716, 77.5946) ")).toEqual({ lat: 12.9716, lng: 77.5946 });
    expect(parseGeoPoint("-33.8688, 151.2093")).toEqual({ lat: -33.8688, lng: 151.2093 });
  });

  it("keeps the words a person put beside the pair, and never infers any", () => {
    expect(parseGeoValue("12.9716, 77.5946 @ Mysuru Palace")).toEqual({
      point: { lat: 12.9716, lng: 77.5946 },
      label: "Mysuru Palace",
    });
    // The label is theirs: no place name is looked up, so a bare pair has none.
    expect(parseGeoValue("12.9716, 77.5946")?.label).toBeNull();
  });

  it("refuses everything that is not a place on this Earth", () => {
    expect(parseGeoPoint("Mysuru Palace")).toBeNull();
    expect(parseGeoPoint("12.9716")).toBeNull();
    expect(parseGeoPoint("")).toBeNull();
    expect(parseGeoPoint(null)).toBeNull();
    expect(parseGeoPoint(undefined)).toBeNull();
    // Mercator has no row beyond ±85.0511, and a longitude stops at ±180.
    expect(parseGeoPoint("88.0, 77.5946")).toBeNull();
    expect(parseGeoPoint("12.9716, 190.0")).toBeNull();
    expect(parseGeoPoint("nan, nan")).toBeNull();
    expect(parseGeoPoint("12.9716, 77.5946, 3")).toBeNull();
  });

  it("writes a point back as the text a block carries", () => {
    expect(formatGeoPoint({ lat: 12.9716, lng: 77.5946 })).toBe("12.97160, 77.59460");
  });

  it("links the same place on openstreetmap.org", () => {
    const url = osmPageUrl({ lat: 12.9716, lng: 77.5946 }, 15);
    expect(url).toBe("https://www.openstreetmap.org/?mlat=12.9716&mlon=77.5946#map=15/12.9716/77.5946");
  });
});

describe("the tiles of one square", () => {
  const point = { lat: 12.9716, lng: 77.5946 };

  it("asks the tile server for at most nine tiles, and places the point at the centre", () => {
    const plan = tileSquare(point, 180, 15);
    expect(plan.zoom).toBe(15);
    expect(plan.tiles.length).toBeGreaterThanOrEqual(4);
    expect(plan.tiles.length).toBeLessThanOrEqual(9);
    expect(plan.marker).toEqual({ left: 90, top: 90 });
    for (const tile of plan.tiles) {
      expect(tile.url).toBe(tileUrl(15, tile.x, tile.y));
      expect(tile.url.startsWith("https://tile.openstreetmap.org/15/")).toBe(true);
    }
    // The tile holding the point covers the centre: the mosaic is shifted, not the marker.
    const centre = plan.tiles.find((tile) => tile.left <= 90 && tile.left + TILE_PX > 90 && tile.top <= 90 && tile.top + TILE_PX > 90);
    expect(centre).toBeDefined();
  });

  it("keeps every tile inside the world, wrapping longitude and dropping a polar row", () => {
    const plan = tileSquare(point, 180, 2);
    expect(plan.tiles.every((tile) => tile.x >= 0 && tile.x < 4 && tile.y >= 0 && tile.y < 4)).toBe(true);
    // A place at the very top of Mercator's range has a first row above it, which has no
    // tiles: the square draws what exists rather than a wrong row from the other pole.
    const north = tileSquare({ lat: 85.0511, lng: 0 }, 180, 1);
    expect(north.tiles.every((tile) => tile.y >= 0 && tile.y < 2)).toBe(true);
  });

  it("clamps a zoom a tile server could not answer for", () => {
    expect(tileSquare(point, 180, 99).zoom).toBe(19);
    expect(tileSquare(point, 180, -4).zoom).toBe(0);
    expect(tileSquare(point, 180, Number.NaN).zoom).toBe(15);
  });
});

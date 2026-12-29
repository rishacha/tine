// A VIEW over many places (ADR 0102): where each place sits in a pane of pixels, which place is
// under a pixel, and the centre+zoom that frames a whole set. This is the arithmetic a map view
// needs and a single square does not: the projection itself stays in `map/geo.ts` (one spelling),
// and everything here is pure — a pane, a drag and a search result all read the same functions.
import { DEFAULT_ZOOM, TILE_PX, projectPoint, unprojectPoint, type GeoPoint } from "./geo";

/** The zoom range a pane offers. The tile server serves 0–19; below 3 a pane is mostly ocean, so
 *  a view clamps to the range it can actually show. */
export const MIN_ZOOM = 2;
export const MAX_ZOOM = 19;

/** The zoom a pane opens at when nothing narrower is asked for: a city, so a handful of nearby
 *  places are each distinguishable — a square's neighbourhood (15) would show only one. */
export const VIEW_ZOOM = 11;

/** Clamp a pane's zoom into the range it can serve. O(1). */
export function clampViewZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return VIEW_ZOOM;
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(zoom)));
}

/** Where `point` sits inside a `width`×`height` pane centred on `center`, in CSS pixels from the
 *  pane's top-left: the two projections, subtracted, plus the pane's own centre. A marker drawn at
 *  this offset is exactly over its place, whatever the pane's size. O(1). */
export function screenOffset(
  center: GeoPoint,
  point: GeoPoint,
  zoom: number,
  width: number,
  height: number,
): { left: number; top: number } {
  const c = projectPoint(center, zoom);
  const p = projectPoint(point, zoom);
  return { left: width / 2 + (p.x - c.x), top: height / 2 + (p.y - c.y) };
}

/** The place under a pane pixel — {@link screenOffset}'s inverse. Panning (which drag delta became
 *  a new centre) and picking (which place the pointer landed on) both ask this one question. O(1). */
export function pointAtOffset(
  center: GeoPoint,
  offset: { left: number; top: number },
  zoom: number,
  width: number,
  height: number,
): GeoPoint {
  const c = projectPoint(center, zoom);
  return unprojectPoint(c.x - width / 2 + offset.left, c.y - height / 2 + offset.top, zoom);
}

/** A latitude/longitude box that contains every given point. */
export interface GeoBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

/** The box around `points`, or null for none. O(points). */
export function boundsOf(points: readonly GeoPoint[]): GeoBounds | null {
  if (!points.length) return null;
  let north = -Infinity;
  let south = Infinity;
  let east = -Infinity;
  let west = Infinity;
  for (const point of points) {
    if (point.lat > north) north = point.lat;
    if (point.lat < south) south = point.lat;
    if (point.lng > east) east = point.lng;
    if (point.lng < west) west = point.lng;
  }
  return { north, south, east, west };
}

/** The centre and zoom that frame every point inside a `width`×`height` pane, with `padding` px
 *  of margin, or null when there are no points (the caller keeps its own default). A single point
 *  opens at {@link VIEW_ZOOM}. The fit is computed in projected pixels (Mercator's y is not linear
 *  in latitude, so a naive midpoint would drift), then the largest zoom whose content still fits
 *  is chosen. O(points). */
export function fitView(
  points: readonly GeoPoint[],
  width: number,
  height: number,
  padding = 48,
): { center: GeoPoint; zoom: number } | null {
  const bounds = boundsOf(points);
  if (!bounds) return null;
  const usableWidth = Math.max(1, width - padding * 2);
  const usableHeight = Math.max(1, height - padding * 2);
  // Project the corners at zoom 0: the projection scales by 2**zoom, so one fit answers every zoom.
  const northWest = projectPoint({ lat: bounds.north, lng: bounds.west }, 0);
  const southEast = projectPoint({ lat: bounds.south, lng: bounds.east }, 0);
  const spanX = Math.abs(southEast.x - northWest.x);
  const spanY = Math.abs(southEast.y - northWest.y);
  const centerX = (northWest.x + southEast.x) / 2;
  const centerY = (northWest.y + southEast.y) / 2;
  const center = unprojectPoint(centerX, centerY, 0);
  if (spanX < 1 && spanY < 1) return { center, zoom: VIEW_ZOOM };
  const zoomFor = (span: number, extent: number) => (span < 1 ? MAX_ZOOM : Math.log2(extent / span));
  const zoom = clampViewZoom(Math.floor(Math.min(zoomFor(spanX, usableWidth), zoomFor(spanY, usableHeight))));
  return { center, zoom };
}

/** The world's own pixel width at `zoom` — the wrap point a pane's x clamps to. O(1). */
export function worldWidth(zoom: number): number {
  return 2 ** clampViewZoom(zoom) * TILE_PX;
}

export { DEFAULT_ZOOM };

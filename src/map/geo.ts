// A point on the map, and the tiles that draw it — no DOM, no network, no store: every
// function here is pure arithmetic over a value a block carries (ADR 0098). The ONE
// spelling of a place is a `location::` property (`12.9716, 77.5946`), because that value
// has to survive being typed, copied and pasted by a person, and a coordinate pair is the
// smallest thing that can mean exactly one place.
//
// The tiles are OpenStreetMap's raster tiles (`tile.openstreetmap.org`), read as plain
// `<img>` elements: the Tauri CSP already allows `https:` images, and the tile server's
// usage policy asks for attribution and forbids bulk use — so a square asks for the four
// to nine tiles it actually shows, and `MapSquare` draws whatever arrives.

/** A place on the Earth: the two numbers every map service agrees on (WGS84). */
export interface GeoPoint {
  lat: number;
  lng: number;
}

/** A `location::` value: the point, and the words a person put beside it
 *  (`12.9716, 77.5946 @ Mysuru Palace`). The label is theirs, never inferred. */
export interface GeoValue {
  point: GeoPoint;
  label: string | null;
}

/** Web Mercator's own limit: a tile server has no row for a latitude beyond it. */
const MAX_LAT = 85.051_128_779_806_6;

/** One tile's edge, in CSS pixels — the tile server's own size, never scaled here. */
export const TILE_PX = 256;

/** The zoom a square asks for when the caller names none: 15 is a neighbourhood
 *  (a hotel, an airport terminal), which is what a record's place usually means. */
export const DEFAULT_ZOOM = 15;

/** A latitude/longitude pair, optionally bracketed. */
const PAIR = /^[[(]?\s*(-?\d+(?:\.\d+)?)\s*(?:[,;]\s*|\s+)(-?\d+(?:\.\d+)?)\s*[\])]?$/;

/** Read a value as a place. Accepts the pair as a map service writes it
 *  (`12.9716, 77.5946`), with any separator a person types (comma, semicolon or
 *  whitespace), wrapped in `[ ]` or `( )`, and an optional `@label` after it. A latitude
 *  outside Mercator's range, a longitude outside ±180, or anything that is not two
 *  numbers, is NOT a place — this never guesses (the honesty rule of ADR 0087). O(value). */
export function parseGeoValue(value: string | null | undefined): GeoValue | null {
  if (!value) return null;
  let text = value.trim();
  if (!text) return null;
  let label: string | null = null;
  const at = text.lastIndexOf("@");
  if (at > 0) {
    label = text.slice(at + 1).trim() || null;
    text = text.slice(0, at).trim();
  }
  const pair = PAIR.exec(text);
  if (!pair) return null;
  const lat = Number(pair[1]);
  const lng = Number(pair[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > MAX_LAT || Math.abs(lng) > 180) return null;
  return { point: { lat, lng }, label };
}

/** Parse a value that must be a bare pair (`{{map 12.97,77.59}}`). O(value). */
export function parseGeoPoint(value: string | null | undefined): GeoPoint | null {
  return parseGeoValue(value)?.point ?? null;
}

/** A point as the text a block carries: five decimals (about a metre), the precision a
 *  map service's own copy button gives. O(1). */
export function formatGeoPoint(point: GeoPoint): string {
  return `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`;
}

/** The point's page on openstreetmap.org — where a reader goes when the tiles cannot be
 *  fetched, and when they want the real thing rather than a square. O(1). */
export function osmPageUrl(point: GeoPoint, zoom = DEFAULT_ZOOM): string {
  return `https://www.openstreetmap.org/?mlat=${point.lat}&mlon=${point.lng}#map=${zoom}/${point.lat}/${point.lng}`;
}

/** Where a reader learns who drew the tiles (the OSM attribution requirement). */
export const OSM_ATTRIBUTION_URL = "https://www.openstreetmap.org/copyright";

/** One raster tile of a square. `left`/`top` are its offsets inside the square, in CSS
 *  pixels: the mosaic is shifted so the PLACE, not a tile corner, is the centre. */
export interface MapTile {
  z: number;
  x: number;
  y: number;
  url: string;
  left: number;
  top: number;
}

/** What one square draws: its zoom, its tiles, and where the marker sits. */
export interface MapSquarePlan {
  zoom: number;
  size: number;
  tiles: MapTile[];
  marker: { left: number; top: number };
}

/** What a rectangular viewport draws: the same tiles and marker as a square, but the width and
 *  height are independent, so a PANE (a map view, not a card) is a plan too. */
export interface MapRectPlan {
  zoom: number;
  width: number;
  height: number;
  tiles: MapTile[];
  marker: { left: number; top: number };
}

/** A tile server's own zoom range. O(1). */
function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return DEFAULT_ZOOM;
  return Math.max(0, Math.min(19, Math.round(zoom)));
}

/** The URL of one tile, in the server's own scheme. O(1). */
export function tileUrl(z: number, x: number, y: number): string {
  return `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
}

/** A longitude wrapped into ±180 (the range a place value admits): a point dragged past the
 *  antimeridian lands on the other side rather than at an impossible coordinate. O(1). */
function wrapLng(lng: number): number {
  return ((lng + 180) % 360 + 360) % 360 - 180;
}

/** A point's pixel position in the WHOLE world at `zoom`, in the server's own Web Mercator —
 *  the ONE place this projection is written, so every surface (a square, a pane, a pin) agrees
 *  where a place is. O(1). */
export function projectPoint(point: GeoPoint, zoom: number): { x: number; y: number } {
  const world = 2 ** clampZoom(zoom) * TILE_PX;
  const x = ((point.lng + 180) / 360) * world;
  const sin = Math.sin((point.lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world;
  return { x, y };
}

/** The place at a world-pixel position — {@link projectPoint}'s inverse. A latitude past
 *  Mercator's own limit clamps to the last row (a drag over the pole stays on the map instead of
 *  going NaN), and a longitude wraps. O(1). */
export function unprojectPoint(x: number, y: number, zoom: number): GeoPoint {
  const world = 2 ** clampZoom(zoom) * TILE_PX;
  const lng = wrapLng((x / world) * 360 - 180);
  const n = Math.PI - (2 * Math.PI * y) / world;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat: Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)), lng };
}

/** The tiles a `width`×`height` viewport needs to show `point` at `zoom`, placed so the point
 *  is exactly at the viewport's centre — one place is one pixel position, whatever the zoom,
 *  which is why a marker can be a plain centre mark (or, in a pane, an offset from the centre).
 *  A longitude wraps around the world (those tiles exist); a latitude does not, so a place near
 *  a pole shows blank rather than a wrong row. O(tiles). */
export function tileRect(point: GeoPoint, width: number, height: number, zoom = DEFAULT_ZOOM): MapRectPlan {
  const z = clampZoom(zoom);
  const world = 2 ** z;
  const { x: px, y: py } = projectPoint(point, z);
  const originX = px - width / 2;
  const originY = py - height / 2;
  const firstX = Math.floor(originX / TILE_PX);
  const firstY = Math.floor(originY / TILE_PX);
  const lastX = Math.floor((originX + width - 1) / TILE_PX);
  const lastY = Math.floor((originY + height - 1) / TILE_PX);
  const tiles: MapTile[] = [];
  for (let y = firstY; y <= lastY; y += 1) {
    if (y < 0 || y >= world) continue;
    for (let x = firstX; x <= lastX; x += 1) {
      const wrapped = ((x % world) + world) % world;
      tiles.push({
        z,
        x: wrapped,
        y,
        url: tileUrl(z, wrapped, y),
        left: x * TILE_PX - originX,
        top: y * TILE_PX - originY,
      });
    }
  }
  return { zoom: z, width, height, tiles, marker: { left: width / 2, top: height / 2 } };
}

/** The tiles a square of `size` px needs — {@link tileRect} with one edge, kept for the card and
 *  the macro embed, whose shape has always been a square. O(tiles). */
export function tileSquare(point: GeoPoint, size: number, zoom = DEFAULT_ZOOM): MapSquarePlan {
  const rect = tileRect(point, size, size, zoom);
  return { zoom: rect.zoom, size, tiles: rect.tiles, marker: rect.marker };
}


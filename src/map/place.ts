// Where a block's (and a page's) place lives (ADR 0098). The KEYS are a contract, not a
// heuristic: a `location::` value IS a point, so the outline can offer a map square for one
// without consulting a tag's schema — while a pair spelled under any other key keeps the
// ordinary property row it had. Pure enough to sit in `map/`: the property reads go through
// the ONE document accessor (`blockProperty`, `readPageProperty`), never the store's own state.
import { blockProperty, node as docNode, readPageProperty } from "../document";
import { parsePageRefValue } from "../vocab/refValue";
import { parseGeoValue, type GeoValue } from "./geo";

/** The property keys whose value is a place. `location` is the documented spelling; the
 *  others are what a person writes when they mean the same thing. */
export const LOCATION_KEYS = ["location", "geo", "geolocation"] as const;

/** Is this property key one that names a place? O(keys). */
export function isLocationKey(key: string): boolean {
  const norm = key.trim().toLowerCase();
  return (LOCATION_KEYS as readonly string[]).includes(norm);
}

/** The place a PAGE declares in its own properties — the same key contract, so a page is a record
 *  that can own a place (ADR 0098/0099): a place page names its coordinates once, and every block
 *  that references the page (or shows a property of it) reads the same pair. The first key that
 *  PARSES wins, exactly as {@link blockLocation}. O(keys). */
export function pageLocation(pageName: string | null | undefined): GeoValue | null {
  if (!pageName) return null;
  for (const key of LOCATION_KEYS) {
    const value = readPageProperty(pageName, key);
    const place = value ? parseGeoValue(value) : null;
    if (place) return place;
  }
  return null;
}

/** The place a BLOCK's own `location::` names, or null when it names none. The first key that
 *  PARSES wins, so a block carrying both `location::` and `geo::` shows the one a reader meets
 *  first, and a key whose value is prose is simply not a place. O(keys). */
export function blockLocation(id: string | undefined): GeoValue | null {
  if (!id) return null;
  for (const key of LOCATION_KEYS) {
    const value = blockProperty(id, key);
    const place = value ? parseGeoValue(value) : null;
    if (place) return place;
  }
  return null;
}

/** The place a RECORD's `location::` names, following a value that points at a place PAGE
 *  (ADR 0098/0099/0101): the block's own pair when it carries one, else the pair of the page the
 *  value names (`location:: [[Fort Kochi]]` → Fort Kochi's own coordinates). This is what lets a
 *  map view draw a trip's bookings, whose `location::` names place pages rather than pairs — one
 *  hop, and a value that names neither a pair nor a loaded place page names no place (never a
 *  guess). O(keys + one page read). */
export function recordLocation(id: string | undefined): GeoValue | null {
  if (!id) return null;
  for (const key of LOCATION_KEYS) {
    const value = blockProperty(id, key);
    if (!value) continue;
    const own = parseGeoValue(value);
    if (own) return own;
    const page = parsePageRefValue(value);
    const named = page ? pageLocation(page) : null;
    if (named) return named;
  }
  // A block with no place of its own may live on a place page: the page's own `location::` is the
  // record's place, exactly as `{{map}}` falls back to it.
  return pageLocation(docNode(id)?.page);
}

/** The place pages a record's `location::` names (for a caller that must ensure they are loaded
 *  before the place can be read). O(keys). */
export function recordLocationPages(id: string | undefined): string[] {
  if (!id) return [];
  const out: string[] = [];
  for (const key of LOCATION_KEYS) {
    const value = blockProperty(id, key);
    const page = value ? parsePageRefValue(value) : null;
    if (page) out.push(page);
  }
  return out;
}

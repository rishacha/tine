// Where a block's place lives (ADR 0098). The KEYS are a contract, not a heuristic: a
// `location::` value IS a point, so the outline can offer a map square for one without
// consulting a tag's schema — while a pair spelled under any other key keeps the ordinary
// property row it had. Pure enough to sit in `map/`: the property read goes through the
// ONE document accessor (`blockProperty`), never the store's own state.
import { blockProperty } from "../document";
import { parseGeoValue, type GeoValue } from "./geo";

/** The property keys whose value is a place. `location` is the documented spelling; the
 *  others are what a person writes when they mean the same thing. */
export const LOCATION_KEYS = ["location", "geo", "geolocation"] as const;

/** Is this property key one that names a place? O(keys). */
export function isLocationKey(key: string): boolean {
  const norm = key.trim().toLowerCase();
  return (LOCATION_KEYS as readonly string[]).includes(norm);
}

/** The place a block's own `location::` names, or null when it names none. The first key
 *  that PARSES wins, so a block carrying both `location::` and `geo::` shows the one a
 *  reader meets first, and a key whose value is prose is simply not a place. O(keys). */
export function blockLocation(id: string | undefined): GeoValue | null {
  if (!id) return null;
  for (const key of LOCATION_KEYS) {
    const value = blockProperty(id, key);
    const place = value ? parseGeoValue(value) : null;
    if (place) return place;
  }
  return null;
}

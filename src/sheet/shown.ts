// WHAT a cell shows when its declared type can read THROUGH its value (ADR 0099).
//
// A column may point at a record — `((block-id))`, or `[[Page]]` — and show one of that record's
// own properties, which is how a trip plan carries `expense=number:amount` (the amount of the
// expense the booking names) or a `location=geo` whose value is a place page.
//
// This is deliberately NOT ADR 0084's `lookup`, which resolves through the query engine over a
// whole collection. This reads ONE hop of ONE property from the store a surface already has
// loaded, so a cell can answer it while drawing: a block's own property through `blockProperty`,
// a page's own through `readPageProperty`, and a place through the location-key contract ADR 0098
// already declares (`map/place.ts`). There is no index, no recursion and no cycle to guard: the
// shown value is a value, never another reference to follow.
//
// Nothing here writes. A shown value is ANOTHER record's data, so a cell that shows it is
// read-only — changing it belongs on that record, which is where the cell's own link goes.
import { blockProperty, node as docNode, pageByName, readPageProperty } from "../document";
import { parseGeoValue, type GeoValue } from "../map/geo";
import { LOCATION_KEYS } from "../map/place";
import { parseBlockRefValue } from "../vocab/refValue";
import { isShowsProperty, type FieldType } from "./config";
import type { FieldValue } from "./fields";

/** The record a cell's value points at, when this store can see it. */
export type RefTarget =
  | { kind: "block"; id: string }
  | { kind: "page"; page: string };

/** A value that is exactly one page link. */
const PAGE_LINK = /^\[\[([^\]\n\r]+)\]\]$/;

/** What a value points at: a block reference to a block this store has loaded, or a page link to
 *  a page it has loaded. Null in every other case — a plain value, a malformed token, or a target
 *  this store cannot see — because "cannot say" must never become a claim (ADR 0086). O(1). */
export function refTargetOf(raw: string | null | undefined): RefTarget | null {
  if (!raw) return null;
  const id = parseBlockRefValue(raw);
  if (id) return docNode(id) ? { kind: "block", id } : null;
  const page = PAGE_LINK.exec(raw.trim())?.[1]?.trim();
  return page && pageByName(page) ? { kind: "page", page } : null;
}

/** One property of the target, spelled the way the field reader spells every value. A block's own
 *  line is read by the ONE property reader; a page's own properties are the page's (the same two
 *  sources the property panel reads). A blank value is an absent one — this substrate removes a
 *  property line rather than keeping an empty one (ADR 0026). O(property text). */
export function readTargetProperty(target: RefTarget, property: string): FieldValue | null {
  const value = target.kind === "block" ? blockProperty(target.id, property) : readPageProperty(target.page, property);
  const text = value?.trim() ?? "";
  return text ? { text, raw: value ?? text } : null;
}

/** The place the target names, or null: the same key contract a block's own place is read
 *  through, applied to the target (ADR 0098). A place page that declares `location::` IS a place,
 *  and so is a block that carries one, so a `geo` column needs no payload to know what to read. */
export function readTargetPlace(target: RefTarget): { value: FieldValue; place: GeoValue } | null {
  for (const key of LOCATION_KEYS) {
    const value = readTargetProperty(target, key);
    const place = value ? parseGeoValue(value.raw ?? value.text) : null;
    if (value && place) return { value, place };
  }
  return null;
}

/** The value a cell SHOWS, given its declared type (ADR 0099): the target's named property when
 *  the type names one, the target's PLACE when the column is a `geo` (whose place is a contract,
 *  not a name), and the value itself in every other case — which includes a value that points at
 *  nothing this store can see, so the cell keeps the reference the file writes. O(one hop). */
export function shownValue(type: FieldType | undefined, value: FieldValue | null | undefined): FieldValue | null {
  if (!value) return null;
  const property = isShowsProperty(type) ? type.property : type === "geo" ? null : undefined;
  if (property === undefined) return value;
  const target = refTargetOf(value.raw ?? value.text);
  if (!target) return value;
  return (property === null ? readTargetPlace(target)?.value : readTargetProperty(target, property)) ?? value;
}

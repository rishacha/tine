// Finding a place by NAME (ADR 0102): the one network call the map view makes. Everything else —
// tiles, projection, a place value — is offline arithmetic; a search has to ask somebody, and the
// somebody is OpenStreetMap's own geocoder (Nominatim), the same project the tiles come from, so a
// graph needs no key and no account. The parse is pure and defensive: a result that is not a place
// on this Earth is dropped, never guessed at (the honesty rule of ADR 0087/0098).
import { parseGeoValue, type GeoPoint } from "./geo";

/** One place a search found: the point, the words to show, and the full address the geocoder gave. */
export interface PlaceResult {
  point: GeoPoint;
  /** The place's short name, or the leading words of its address when it has none. */
  name: string;
  /** The whole address line the geocoder returned, shown as the result's detail. */
  address: string;
}

/** The geocoder's endpoint. Nominatim's usage policy asks a client to identify itself and to keep
 *  the volume modest; the app sends one request per submitted search, no polling, and the browser
 *  sets the identifying headers. */
export const NOMINATIM_SEARCH = "https://nominatim.openstreetmap.org/search";

/** The URL a search asks. `limit` bounds the work the server and the list each do. O(query). */
export function searchUrl(query: string, limit = 6): string {
  const params = new URLSearchParams({ format: "jsonv2", limit: String(limit), q: query });
  return `${NOMINATIM_SEARCH}?${params.toString()}`;
}

/** The first words of an address, for a result the geocoder did not name. O(text). */
function leadingWords(address: string): string {
  const head = address.split(",")[0]?.trim() ?? "";
  return head || address.trim();
}

/** Read the geocoder's JSON into places: a pair within the Earth's range and some words to show.
 *  A malformed entry, an out-of-range coordinate or an entry with no words is dropped — a search
 *  list never invents a place. O(entries). */
export function parseSearchResults(data: unknown): PlaceResult[] {
  if (!Array.isArray(data)) return [];
  const out: PlaceResult[] = [];
  for (const entry of data) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as { lat?: unknown; lon?: unknown; name?: unknown; display_name?: unknown };
    const address = typeof record.display_name === "string" ? record.display_name.trim() : "";
    const named = typeof record.name === "string" ? record.name.trim() : "";
    // The geocoder spells a point as strings; the parser is the ONE place that decides what a
    // place is, so a pair is fed back through it rather than re-validated here.
    const place = parseGeoValue(`${record.lat},${record.lon}`);
    if (!place) continue;
    const name = named || leadingWords(address);
    if (!name) continue;
    out.push({ point: place.point, name, address: address || name });
  }
  return out;
}

/** A fetch function the caller can substitute (tests, a host with its own transport). */
export type FetchLike = (url: string, init?: { headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

/** Search the geocoder for `query`. Rejects on a blank query, a refused response or an unreachable
 *  network — the caller shows the failure rather than an empty list, so "no results" and "could
 *  not ask" never look the same. O(network). */
export async function searchPlaces(query: string, fetchImpl?: FetchLike): Promise<PlaceResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const doFetch = fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  const response = await doFetch(searchUrl(trimmed), { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`search failed: ${response.status}`);
  return parseSearchResults(await response.json());
}

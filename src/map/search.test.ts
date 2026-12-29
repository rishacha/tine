import { describe, expect, it, vi } from "vitest";
import { parseSearchResults, searchPlaces, searchUrl } from "./search";

// ADR 0102: the map view's one network call is a geocoder lookup. The parse never invents a place,
// and a failed search is an error — never the same empty list as "no such place".

describe("reading a geocoder's answer", () => {
  it("keeps the named place and its address", () => {
    const results = parseSearchResults([
      { lat: "12.3052", lon: "76.6552", name: "Mysore Palace", display_name: "Mysore Palace, Mysuru, Karnataka, India" },
    ]);
    expect(results).toEqual([
      {
        point: { lat: 12.3052, lng: 76.6552 },
        name: "Mysore Palace",
        address: "Mysore Palace, Mysuru, Karnataka, India",
      },
    ]);
  });

  it("names a result the geocoder left unnamed by its address's leading words", () => {
    const results = parseSearchResults([{ lat: "1", lon: "2", display_name: "Some Beach, Goa, India" }]);
    expect(results[0].name).toBe("Some Beach");
  });

  it("drops anything that is not a place on this Earth, or has no words", () => {
    expect(parseSearchResults([
      { lat: "not-a-number", lon: "2", display_name: "Nowhere" },
      { lat: "88", lon: "2", display_name: "Beyond Mercator" },
      { lat: "1", lon: "2" },
      { lat: "1", lon: "2", display_name: "   " },
      "junk",
      null,
    ])).toEqual([]);
  });

  it("treats a non-array answer as no results", () => {
    expect(parseSearchResults(null)).toEqual([]);
    expect(parseSearchResults({ error: "rate limited" })).toEqual([]);
  });
});

describe("asking the geocoder", () => {
  it("builds a URL that carries the query and a bound", () => {
    const url = searchUrl("Mysore Palace", 6);
    expect(url).toContain("q=Mysore+Palace");
    expect(url).toContain("limit=6");
    expect(url).toContain("format=jsonv2");
  });

  it("does not ask for a blank query", async () => {
    const fetchImpl = vi.fn();
    expect(await searchPlaces("   ", fetchImpl)).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns the parsed places on success", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => [{ lat: "12", lon: "77", name: "Bengaluru" }] }));
    const results = await searchPlaces("Bengaluru", fetchImpl);
    expect(results).toEqual([{ point: { lat: 12, lng: 77 }, name: "Bengaluru", address: "Bengaluru" }]);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("rejects on a refused response, so 'no results' and 'could not ask' differ", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) }));
    await expect(searchPlaces("Kochi", fetchImpl)).rejects.toThrow("503");
  });
});

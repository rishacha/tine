import { afterEach, beforeAll, expect, it } from "vitest";
import { initParser } from "../render/parse";
import { resetStore } from "../document";
import { setDoc } from "../document/model";
import { recordLocation, recordLocationPages } from "./place";

// ADR 0102: a map view reads a record's place one hop further than a single block does — a child
// whose `location::` names a place PAGE (a trip booking) is a pin at that page's own coordinates.

beforeAll(() => initParser());
afterEach(() => resetStore());

function load() {
  resetStore();
  setDoc({
    byId: {
      trip: { id: "trip", raw: "Trip", collapsed: false, parent: null, page: "Trip", children: ["bare", "named", "plain"] },
      bare: { id: "bare", raw: "Airport\nlocation:: 13.1989, 77.7068", collapsed: false, parent: "trip", page: "Trip", children: [] },
      named: { id: "named", raw: "Homestay\nlocation:: [[Fort Kochi]]", collapsed: false, parent: "trip", page: "Trip", children: [] },
      plain: { id: "plain", raw: "Pack light", collapsed: false, parent: "trip", page: "Trip", children: [] },
      kochi: { id: "kochi", raw: "By the sea", collapsed: false, parent: null, page: "Fort Kochi", children: [] },
    },
    pages: [
      { name: "Trip", kind: "page", title: "Trip", preBlock: null, roots: ["trip"], format: "md", readOnly: false, guide: false },
      { name: "Fort Kochi", kind: "page", title: "Fort Kochi", preBlock: "location:: 9.9312, 76.2673 @ Fort Kochi", roots: ["kochi"], format: "md", readOnly: false, guide: false },
    ],
    feed: ["Trip", "Fort Kochi"],
    loaded: true,
  });
}

it("reads a block's own pair as its place", () => {
  load();
  expect(recordLocation("bare")).toEqual({ point: { lat: 13.1989, lng: 77.7068 }, label: null });
});

it("follows a value that names a place page to that page's coordinates", () => {
  load();
  expect(recordLocation("named")).toEqual({ point: { lat: 9.9312, lng: 76.2673 }, label: "Fort Kochi" });
});

it("names no place for a record that carries none", () => {
  load();
  expect(recordLocation("plain")).toBeNull();
  expect(recordLocation(undefined)).toBeNull();
});

it("lists the place pages a record names, so a caller can load them", () => {
  load();
  expect(recordLocationPages("named")).toEqual(["Fort Kochi"]);
  expect(recordLocationPages("bare")).toEqual([]);
});

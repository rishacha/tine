# 0102. A map view aggregates locations — a pane of tiles, a search, and pins you can place

- **Status:** Proposed
- **Date:** 2026-12-30
- **Follows:** [0098](0098-a-place-is-a-location-value-and-the-map-square-says-where-it-reads.md)
  (a place is a `location::` pair, seen as a map square), [0099](0099-a-column-may-show-a-property-of-the-record-it-names.md)
  (a column may read through its value), [0101](0101-a-place-is-a-page-and-a-location-names-it.md)
  (a place is a page and a location names it), [0083](0083-chart-and-calendar-are-view-values.md)
  (a view is a `tine.view::` value).

## Context

ADR 0098 drew one place: a square beside a value. ADR 0101 made a place a page. Both answer "where
is *this* record?" — neither answers "where is *everything*?", which is the question a trip plan
asks the moment it has more than one booking. The calendar already answers its own version of that
question: many records with a `when` are drawn together as one time view. There was no equivalent
for `location::`.

Two more things were missing for a place to be *chosen* rather than typed:

- **A search.** A coordinate pair is the honest storage, but nobody knows the pair for a hotel. The
  only way to get one was to open another map service and copy it.
- **A way to mark a found place.** Even with the pair in hand, writing `location::` by hand is the
  step that makes a map a reader instead of a planner.

And the tile square could not grow into a view on its own: it centres one place, has no drag, no
zoom controls, and its tiles are sized to a card, not a pane.

## Decision

We will add a **map view** — a new `tine.view::` value, `map` — that aggregates the places of its
rows onto one interactive pane of OpenStreetMap tiles:

- **The rows are the pins.** Every child that names a place (its own `location::` pair, or the pair
  of the place PAGE its value names, ADR 0101) is a marker. Clicking a marker opens the record that
  owns it, through the app's one link gesture. The view reads places with the same one-hop reader a
  `geo` cell uses; it adds no index and no store.
- **The pane is the square, scaled up.** The same `map/geo.ts` projection, the same tiles, the same
  `<img>`-only drawing — no map library, no key, no script. A drag pans, the controls and the wheel
  zoom, and the pin's screen position is the projection of its place minus the centre's
  (`map/viewport.ts`), so a marker is always exactly over its place.
- **A search finds a place by name.** The one network call the view makes is OpenStreetMap's
  geocoder (Nominatim), the same project the tiles come from. A result is a point and its words; a
  refused or unreachable search is stated, never shown as "no results".
- **A click marks a place.** On a writable page, clicking the pane (or picking a search result)
  writes a new child's `location::` through the same guarded property path every other edit uses —
  one undo step, a label written beside the pair when a search gave one. On a read-only page the
  view stays a reader.
- **The view never lies.** Tiles that do not arrive turn the pane into a stated fallback (the
  centre's coordinates and the link to the same place on openstreetmap.org) rather than a blank
  grid.

The projection's inverse (`unprojectPoint`) and the pane arithmetic (`screenOffset`, `pointAtOffset`,
`fitView`) live in `map/`, pure and unit-tested, so the view holds no geography of its own.

## Consequences

- A trip, a day's expenses, a list of venues each become a map by adding `tine.view:: map` to the
  block that lists them — the calendar's idea applied to `location::`. Time and space now read
  together: a table for the plan, a calendar for the when, a map for the where.
- The geocoder is the app's **first** outbound request that is not a tile: it names a search to a
  third party. It is one request per submitted search (no polling, no typing-as-you-go), the query
  is the user's own words, and a graph with no network still shows its pins — the search is the
  only feature that needs the network, and it says so when it fails.
- The tile server's policy (ADR 0098) is unchanged and now matters more: a pane asks for the tiles
  it shows, at the zoom it shows them, and nothing prefetches.
- Placing a pin is a **write to the record the view belongs to** (a new child). It goes through the
  guarded property path, is one undo step, and is refused on a read-only page — the view has no
  private store and no side channel.
- Choosing a place from the map is now possible without leaving the graph; the pair still lands in
  the file as text, so the value a person can read, copy and paste is unchanged.

## Alternatives

- **A map library (Leaflet/MapLibre).** Rejected: it is a dependency, a bundle and a key for what a
  mosaic of `<img>` tiles already does; ADR 0098 chose the plain-tiles path and this view keeps it.
- **Geocode on every value to draw a label.** Rejected: it would send every place in a graph to a
  third party on every render, and invent a name the person did not write (the honesty rule of
  0087/0098). The label is the record's own first line, or the words a search gave.
- **A separate "places" store or index.** Rejected: the pins are the rows the view already has,
  read through the one-hop place reader; an index would be a second source of truth for `location::`.
- **Reverse-geocoding a clicked point into an address automatically.** Deferred: it is a second
  network call per pick and writes words the person did not choose. A picked search result carries
  its name; a bare click writes the pair, which is what the value is for.

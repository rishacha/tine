# ADR 0098 — A place is a `location::` value, and the map square is a network read that says so

Date: 2026-12-29 · Status: Proposed. Follows 0087 (a tag is a page with a schema) and 0083 (a view
is a value); 0030/0086 for reads that go through the one query/vocabulary path.

## Context

A record that happened somewhere — a hotel, a flight, a photo, a run — can only be *placed* by a
pair of numbers, and a pair of numbers is not readable. Anything that draws a map needs the same
three things settled: one spelling for a place, one way to see it, and one honest answer for when
there is no network.

Tine is an offline-first desktop app that already reads some things from the network (a YouTube
embed is a sandboxed iframe, and the Tauri CSP allows `https:` images), and it already has the
pieces a small map needs: a macro dispatch that turns `{{name …}}` into a component
(`render/inline.tsx`), a hover-card pattern proven by the calendar's preview
(`calendar/preview.ts` + one surface component), a field-type union that decides a column's
control and presentation (`sheet/config.ts`, `sheet/cellPresentation.ts`), and property rows that
render a block's own keys (`render/PropertyRows.tsx`).

## Decision

- **One spelling: `location:: 12.9716, 77.5946`.** A WGS84 pair, separated by a comma, a semicolon
  or whitespace, optionally bracketed, optionally labelled (`… @ Mysuru Palace`). ONE parser reads
  it (`src/map/geo.ts`) and it refuses anything that is not two numbers inside the tile server's
  range — a latitude beyond Mercator's limit is not a place, and neither is prose. `geo::` and
  `geolocation::` are accepted as the same key; no other key is ever read as a place, and no place
  name is ever looked up (a geocoder is a second network dependency, and a guessed place is worse
  than none).
- **The square is OpenStreetMap's own raster tiles**, drawn as plain `<img>` elements — no map
  library, no key, no script — placed so the point is exactly the centre of the square
  (`tileSquare`: the mosaic is shifted, not the marker), with the attribution OSM's tile policy
  requires and a link to the same place on openstreetmap.org.
- **The network read is visible, bounded and optional.** A tile that does not arrive — offline, a
  blocked network, a refusing server — turns the square into a stated fallback: the coordinates
  (and the label), a note that the tiles are unavailable, and the link out. A square asks for the
  four to nine tiles it shows and nothing else, `loading="lazy"` defers them, and the hover square
  exists only while the pointer rests on a value.
- **Two ways to see a square.** `{{map}}` embeds one in a block and reads the block's OWN
  `location::`, so a trip's blocks show where they are without repeating a coordinate; and a value
  offers one on hover — the block's own property row, and a column DECLARED `geo`
  (`tine.fields:: location=geo`) in a sheet. There is ONE card per window
  (`components/WindowOverlays.tsx`), placed by the app's own popover arithmetic, and it takes no
  pointer events, so the value under it keeps the click and the drag.
- **`geo` is a declarable schema type** (`SCHEMA_PROP_TYPES`), so a tag page can say a record HAS a
  place, a table can show that column, and the cell keeps the text a person wrote — its label when
  it has one — with the square as the affordance beside it.

## Consequences

- A graph now reads from one third-party host while a square is on screen. It is a READ, never a
  write, and the tile server's own policy shapes it: attribution on every square, no bulk use, and
  a link out for a reader who wants the real map. An offline option (a bundled tile pack, or a
  host-side proxy) fits behind the same `MapSquare` component.
- **Travel time is deliberately not here.** Estimating the time between two calendar records needs
  two places and a routing engine — a second network dependency with its own failure mode — and it
  must never look like a recorded fact. What it will need already exists: a calendar event carries
  its own row (`collector.ts`), `blockLocation(row.id)` answers a record's place, and the collector
  is the one place that builds a day's items. A later ADR decides whether the duration between two
  places is a *recorded* value or an *estimate* the view shows, and this ADR fixes the principle:
  an estimate is shown as an estimate, never written as a record.
- Costs we accept: a place name is never geocoded (`location:: Mysuru Palace` is prose, not a
  place); the square is a small square, not a map to pan and zoom; a label lives in the value
  rather than on a page of its own; and a macro's arguments are split on commas by the parser, so
  the explicit `{{map …}}` form takes the pair with whitespace or a semicolon (the property form,
  which is the documented spelling, is unaffected).

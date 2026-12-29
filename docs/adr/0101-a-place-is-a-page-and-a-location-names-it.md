# 0101. A place is a page — the map block — and a location names it

- **Status:** Proposed
- **Date:** 2026-12-29
- **Follows:** [0098](0098-a-place-is-a-location-value-and-the-map-square-says-where-it-reads.md)
  (what a place is written as), [0099](0099-a-column-may-show-a-property-of-the-record-it-names.md)
  (a cell that reads through its value), [0087](0087-tag-pages-own-their-colour-and-schema.md)
  (a tag is a page).

## Context

ADR 0098 settled the spelling of a place: one `location::` value, a WGS84 pair, optionally
labelled (`13.1986, 77.7066 @ Kempegowda T1`), with the square drawn from it. It also named the
cost: **the label lives in the value rather than on a page of its own**. So a place had nothing to
open and nothing that could hold its map — and two records that mean the same place spelled the
pair twice, with no way to say they meant the same thing.

The trip graph already carried the other thing, for two of its places: `Ginger Mysuru` and
`Mysore Palace` are pages whose own `location::` holds the pair and whose body holds a `{{map}}`
block, and the bookings name them (`location:: [[Ginger Mysuru]]`). Rendered side by side, that
table read inconsistently: the rows naming a page were links to a place with a square, and the rows
spelling a pair were a label with nothing to follow — the same fact, two different kinds of thing.

## Decision

We will treat the **place page** — the page that owns the coordinates and carries a `{{map}}`
block — as the place, and a location as a **name for it**:

- A record's place is `location:: [[Place]]`. The pair is written once, on the page, next to the
  map; a record that names the page carries no coordinates of its own.
- The page is the record: it holds the place's notes, icon and colour, and two records that mean
  the same place name the same page — which is what makes a place shared, linkable and openable.
- A surface that must DRAW a place reads that page (`map/placePages`), through the same owned,
  deduped, binding-scoped read the editor uses for a tag page's declared columns, so a place page
  outside the working set still answers.
- A `geo` cell shows the NAME the value wrote — so it reads as the place, and is the link to it,
  before the page is loaded — and the square follows the page's own `location::` once it has been
  read. The block's own `location::` row offers the same square, through the same contract.
- A bare pair stays *readable*: ADR 0098's parser is unchanged, `{{map}}` with an argument still
  takes one, and a value that is prose or an unreadable pair is never guessed at. It is simply not
  the spelling a graph should carry, because it names no page — nothing to open, link or share.

## Consequences

- One read per named place page, deduped and skipped once loaded — the cost of a place being a
  record, paid only by a surface that draws one. A place page is small (its pair and its map), and
  it is exactly the page a click opens, so the read is the one the reader was going to cause anyway.
- A place is now a page a graph accumulates: naming a new place means creating a page. That is the
  point (it is how the place gets a map, notes and a name others can link), and the honest cost is
  that a place a person merely *passes through* — "Kempegowda T1 → Mysuru" — has to be decided:
  either it is a place that deserves a page, or it is prose that belongs in the record's own text.
  The trip's routes are its records' titles; its `location::` names where each one starts.
- The square for a place reference arrives with the page read, so a surface shows the place's name
  first and its map a moment later, rather than showing nothing or a raw `[[…]]`.
- A place page is a place by its `location::` alone — no tag, no schema, no flag. `{{map}}` on that
  page draws its own pair (ADR 0098), which is what makes the page's body the map block.

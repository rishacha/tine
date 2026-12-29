# ADR 0099 — A column may show a property of the record it names

Date: 2026-12-29 · Status: Proposed. Follows 0086 (a `ref` column's vocabulary), 0098 (a place is a
`location::` value) and 0093 (a tag gives its record its fields); deliberately not 0084 (a
`lookup` resolves through the query engine).

## Context

A `ref` column's value points at a record — `((block-id))`, and in the same slot a page link
`[[Page]]` — and until now a cell could only show the display path the vocabulary resolved it to
(ADR 0086). A plan needs more. A trip booking must carry the **amounts** of the two `#expense`
records it is planning with and paying with — the quote it was given, and the expense that was
actually paid — and it must not keep a third, hand-typed number beside them (a `cost:: 4200` that
nobody updates when the fare moves). The same shape appears for places: a booking's `location`
should be able to name a **place page**, the page that owns the coordinates, and then show that
page's place instead of retyping a pair on every row.

ADR 0084 already decided that `lookup`/rollups resolve through the query engine. That is the right
answer for a whole collection; it is the wrong answer for one cell being drawn, which needs one hop
from a store the surface already has loaded — no index, no plan, no query.

## Decision

A declared field type may carry the PROPERTY to read through the value. `tine.fields::` writes
`<type>:<property>` — `planned=number:amount`, `actual=number:amount`, `due=date:paid-on` — and the
value is a reference: the cell shows **that record's own property of that name**, presented as the
type the column declared. `geo` needs no payload: ADR 0098 already makes the location keys a
contract, so a `geo` column whose value names a record draws **that** record's place.

- **One hop, from the store.** A block's own property (`blockProperty`) or a page's own
  (`readPageProperty`). No recursion, no cycle, no index; `src/sheet/shown.ts` is the one reader.
- **The cell stays the link.** The value is still the reference, so the cell is the hyperlink to
  that record through the app's own link gesture (shift → sidebar, ctrl/meta → a tab, alt → the
  other pane), and a block reference lands on the page that holds the block. Double-click still
  edits the REFERENCE.
- **It never writes.** A shown value is another record's data, so a cell that shows it is read-only
  in place: no inline editor, no write-through. The edit belongs on that record — which is where the
  link goes.
- **Every reference in a cell LOOKS like one.** A value that IS a reference wears `.sheet-ref-link`:
  the app's OWN link colour (`--link-color`, what a page reference wears) with an underline on
  hover — whatever kind of reference it names (a `ref` column's record, a looked-up value, a place).
  "Is this clickable?" therefore has ONE answer in a sheet, and it is the same answer for all of
  them. The cell stays a hyperlink first: one click follows the reference, and the editor keeps its
  own gesture (a double click, or the cell's handle), which is the balance a table needs.
- **The record's own state decides whether its value is a plan or a fact.** The cell reads the
  marker the referenced record carries (`facetsOf` on the live node, the resolved DTO otherwise): a
  record that is not done yet reads as the plan's estimate — quieter, with its marker badge beside
  the value — and the SAME column reads as the spent amount once that record is done. One column
  per booking, never a "planned vs actual" pair, and nothing tag-specific: scheduled vs done is the
  substrate's own marker, which every record already has.
- **A record outside the working set still answers.** The store is the fast path, but an expense
  homed on another day is not in it. The cell resolves it through the app's ONE batched path
  (`resolveBatch` — the same one an inline `((id))` uses): the property is read from the resolved
  DTO's own `properties`, and the click follows through `blockRefTarget`, the shared answerer for
  where a block lives and the page it lands on. Coalesced per tick, cached, re-resolved when that
  block's change key advances — and the store wins the moment its page arrives.
- **No vocabulary is needed to display** (the vocabulary keeps its job for the plain `ref` column
  and for the picker, ADR 0086). A reference this store cannot see keeps today's spelling: the raw
  token, drawn by the renderer's own block/page reference.
- **Not a new block type.** Per ADR 0083 a place stays a `location::` value on an ordinary block or
  page. A place PAGE may carry `{{map}}`, which reads the page's own place (amending 0098), so
  "open the place in the sidebar" is the link gesture plus a macro that already exists.
- **The footer follows the cells.** A column aggregate reads the SHOWN value, so
  `prop:actual=sum` totals what the cells print (with the aggregate's own skipped-inputs
  disclosure).
- **Reserved names stay reserved.** `scheduled` — with `state`, `priority`, `deadline`, `tags`,
  `page` — is the substrate's own field, so it cannot be declared with a payload; a plan's two sides
  of money are named `planned` and `actual`.

## Consequences

- A schema line says where a value comes from and what it looks like, in the same `type:payload`
  slot `enum:` already uses. `serializeFields` round-trips it byte for byte and refuses what it
  cannot read.
- The static export has no store to read through (as with `resolveRef`), so an exported sheet prints
  the reference. Honest, and stated.
- Showing a property is a read of another record, so rename or deletion needs no new invalidation:
  the cell reads through the document on each draw.
- A place can now be a page, which is what makes "the column links to the page that has the location
  block" true, and keeps one place spelled once.
- A place PAGE that is not loaded still shows its place: the value's page link is drawn (as any page
  link is), and the coordinates — square and label — appear as soon as the page is in the working
  set. Reading a page's place from outside the working set would need a batched page read, which is
  a later step, deliberately not guessed at here.

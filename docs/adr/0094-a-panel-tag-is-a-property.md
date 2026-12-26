# 0094. A tag added from the panel is a property of the block — and a tag page is a tag the moment it declares itself

- **Status:** Proposed (personal fork; not aimed upstream) — **amends
  [0087](0087-tag-pages-own-their-colour-and-schema.md)** in part: the panel's tags editor no
  longer writes the block's text, and the tag universe gains a source (a page that declares
  itself a tag). Everything else in 0087 stands — the union, first-tag-owns-a-key, the colour
  on the tag page, and the tags editor's parity with the inline dropdown.
- **Date:** 2026-12-26
- **Relates to:** [0026](0026-sheets-field-schema.md) (the `tine.fields::` grammar),
  [0027](0027-sheets-tags-writeback.md) (the span-guided inline tag write — unchanged),
  [0087](0087-tag-pages-own-their-colour-and-schema.md) (the tag page owns its colour and
  schema), [0093](0093-a-tag-gives-its-record-its-fields.md) (adding a tag seeds its declared
  fields)

## Context

Two reports came out of one session in the block's property panel:

1. *"It asks me to create an already existing `#test` tag. It should auto suggest"* — the panel's
   tags editor offered `Create #test` for a `test` tag page that **existed** (the person had set
   its schema up) but that no block carried yet; and it offered Create for a name the block
   **already carried** (whose chip was right above the input).
2. *"`#test` is still coming up in the raw editor — I DON'T WANT THAT"* — accepting a tag wrote it
   as inline `#tag` into the block's first line, so adding a tag from the panel edited the
   person's own sentence.

Root causes. The tag index had two sources — the query engine's *used-as-a-tag* pages
(`(all-page-tags)`) and the inline `#tags` of the **feed** pages — so a page that declares
itself a tag (a `tine.fields::` schema, or `tine.tag-table:: true`: the answer
`tagPageTable.tagTableEnabled` already gives, and the one the page renders itself from) was
invisible until some block carried it, and a tag typed on a page a route or pane loaded never
counted at all. The Create row ignored the block's own tags. And the write went to text because
the tags row reused the sheet's inline delta (ADR 0027) — although **every other row of that
panel writes a property**, `setBlockProperty`.

## Decision

- **The panel's tags editor writes the block's `tags::` property** (`setBlockProperty`), never
  `#tag` in the text. The spelling is `tagRef`'s token minus the `#` (`A`, or `[[A B]]` where the
  name needs brackets), which the property's own reader reads back as the same name. The
  panel's rows are all properties; the tags row is one too.
- **Typing `#tag` inside the text stays the inline editor's path** (Block.tsx's `#` dropdown,
  `writeTagDelta`): where the person typed is where a tag they typed belongs.
- **Removal handles both spellings, and only the item it removes**: a `tags::` item is dropped
  from the property, an inline `#tag` is cut by the caller's guarded tag write — so the `×`
  removes a tag however the block came by it, and every other item keeps its own spelling
  (`[[A B]]` is never rewritten into two tags).
- **The tag universe gains a third source: pages the session holds that declare themselves**
  (`tagPageTable.tagTableEnabled` — `tine.tag-table:: true`, or a declared `tine.fields::`),
  alongside the query engine's used-as-a-tag answer and the tags of loaded content. The index
  now scans **every page the session holds** (`loadedPages`), not only the feed, so a tag typed
  or declared on a page a route, sidebar or pane loaded counts.
- **The Create row is offered only for a name the tag index does not know AND the block does not
  already carry** — creating a tag the block has is not a thing that can happen.
- **`tags::` values are read by the property's own reader** (`tags.ts`
  `tagNamesInPropertyValue`) wherever the index reads them, so `[[A B]]` is one tag named `A B`.

## Consequences

- A tag added from the panel is a **property of the block**: the sentence keeps the words the
  person wrote, the file gains a `tags::` line — a property row, exactly what `amount:: 12.50`
  gets — and the tag still reads everywhere tags read (the panel's chips, the sheet's tag
  column, the tag page, queries), because `tags::` **is** a tag spelling (ADR 0027).
- **Amends 0087's "an accepted tag is written to the block's own text"** for this one control.
  ADR 0027 is untouched: its span-guided inline delta (`writeTagDelta`) is still what removes an
  inline `#tag`, and what the inline editor writes. The sheet's **tag cell** opens this same
  editor, so a table edit is a property too; the board's **card move** still writes the text
  (`SheetBoard` → `writeTagDelta`, ADR 0027's decided write-back) — the remaining place the app
  writes `#tag` into a person's prose, left for its own decision below.
- A tag page is a tag **before its first record**: the class-first workflow ("set the schema up,
  then tag something") now suggests the tag it just created. Stated limit, unchanged from 0087:
  the index can only read pages the session holds, so a tag page never loaded into this session
  is still not suggested — typing it always works, and `(all-page-tags)` covers what the graph
  uses.
- **Review finding, fixed:** a `tags::` value holding `[[Work Meals]]` produced a second, literal
  chip `[[Work Meals]]` beside `Work Meals` in the panel (the index split the value on commas and
  stripped only `#`). The index now uses the property's own reader, so the chips and the block's
  tag facet cannot disagree.
- Costs accepted: a tag from the panel is visible in the file as a `tags::` line (that is what a
  property is, and untagging removes it); and the suggestion set is still not graph-wide, for the
  reason 0087 gave.
- **The `#` picker in the block editor applies a tag to the block** — the same `tags::`
  property — and inserts nothing into the sentence; `[[` remains how a page LINK is written
  ([0095](0095-nothing-places-a-tag-in-the-text.md)). The block's own `tags::` line therefore
  stays out of the raw buffer (its editors are the panel's Tags row and the chips), and its values
  render as chips on the text's line — the chip an inline `#tag` is — never as a `tags: A, B` row.

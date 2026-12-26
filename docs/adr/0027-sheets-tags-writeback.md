# 0027 — Tags write-back and multi-valued group-by (tag boards)

Status: accepted (Jul 7 2026, Phase 6c prerequisite; settled autonomously per
the Sheets build mandate — listed under "Decisions Martin should review") —
**amended 2026-12-26 by [0095](0095-nothing-places-a-tag-in-the-text.md)**: a
gesture that ADDS or MOVES a tag writes the block's own `tags::` property
(`writeTagPropertyDelta`), never the ` #tag` this ADR introduced; removing an
inline `#tag` the person typed still uses the span-guided delta below.

## Context

Sheets v1 reads a block's tags (via lsdoc facets) but never writes them, so
boards can't group by tags — the flagship "reading list by topic" use case.
Tags are inline markup, not a property line: writing them back means editing
the block's first line, which risks corrupting code spans, refs, or URLs if
done with regexes. Spec §3.4 already picked the Notion model for multi-valued
group-by.

## Decision

- Tags write-back is span-guided, delta-shaped — **and now writes the property, not the text**
  ([0095](0095-nothing-places-a-tag-in-the-text.md)): `writeTagPropertyDelta(id, {add, remove})`
  is the one writer every gesture uses (tags editor, sheet cell, board move, the `#` picker in the
  block editor), so no gesture of the app places `#tag` in a person's sentence. The
  `writeTagDelta` delta below is what REMOVES an inline tag the person typed:

- **Add**: append ` #tag` at the end of the block's *first line* (multi-word
  page names → `#[[multi word]]`). Adding a tag the block already has is a
  no-op. **No gesture calls this half since [0095](0095-nothing-places-a-tag-in-the-text.md)** —
  it is kept as the delta API's other side, and the spelling it builds (`tags.ts` `tagRef`) is
  what the property writer borrows minus the `#`.
- **Remove**: locate the tag's `Tag` inline via lsdoc's inline spans on the
  first line and cut exactly that byte range, then normalize the surrounding
  whitespace (never leave doubled spaces). lsdoc spans already exclude
  lookalikes inside code spans/refs/URLs — a `#tag` in a code span is
  invisible to remove, by construction. If the tag exists only *below* the
  first line, remove refuses (returns false) rather than editing body text.
- One parser: the ONLY tag recognizer is lsdoc (facets + spans). No regex
  scanning for `#` anywhere in the write path.

**Multi-valued group-by (Notion model), for boards with
`tine.group-by:: tags`:**

- Columns = observed tag values in first-seen row order, plus `(none)` for
  blocks with zero tags. A card renders in EVERY column whose value it
  carries.
- Moving a card between columns (pointer drag or `Ctrl+←/→`) = remove the
  source column's value + add the target column's value, as ONE undo unit
  (§3.8).
- `(none)` as a drop target is only valid FROM a single-valued card (it is
  then a plain remove). Dropping a multi-valued card on `(none)` is refused —
  silently stripping several tags is too destructive for one gesture.
- Selection identity is (column, row): the other renderings of the same
  card are distinct grid coordinates and render unselected.

## Consequences

- Tag boards become possible with honest markdown round-trip: a card move's file diff is the
  source tag leaving wherever it lived and one `tags::` item arriving (one `#old` cut, or one item
  dropped, plus one item added on the `tags::` line — amended by
  [0095](0095-nothing-places-a-tag-in-the-text.md)).
- First-line-only editing is a real limitation (a body-line tag can't be
  removed from the board), traded for zero risk to block bodies; the cell
  falls back to opening the block for manual editing.
- The delta API keeps every gesture a single minimal edit — no
  full-line rewrites to drift formatting.
- Org: OUT of scope for write-back (amended at 6c build time after checking
  the corpus) — org tags are headline `htags` (`:tag:` suffixes carried on
  the block, no inline span), not `#tag` inlines, so the span-guided
  mechanism doesn't apply. Org tag boards still render; `writeTagDelta`
  returns false on org blocks and moves refuse cleanly. An org write path
  would be a separate, htags-shaped decision.

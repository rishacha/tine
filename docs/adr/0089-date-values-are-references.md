# 0089. A date value is a reference to its day — the record keeps its home

- **Status:** Proposed (personal fork; not aimed upstream). **Extended by
  [0091](0091-the-journal-is-the-time-block.md)** — plan-times (`scheduled`/`deadline`) are
  projections, and a day now lists its own timed records.
- **Date:** 2026-12-15
- **Relates to:** [0088](0088-record-timestamp-decides-the-journal-home.md) (the move half
  of the same promise), [0087](0087-tag-pages-own-their-colour-and-schema.md),
  [0007](0007-data-safety-invariants.md).

## Context

ADR 0088 made a record's timestamp decide its journal home by **moving** the one block —
but only when the record already lives in a journal, so a block on a domain page
(`LifeOS Demo`, an asset page, §2.4's inventory/loan/trip half) never reaches its day at
all. Looking at that day, the user sees **no Linked References section whatsoever**: with
zero rows Tine renders nothing (`src/components/LinkedReferences.tsx`'s gate), and the row
was never there to begin with.

It was never there because a backlink is decided by the **reference index**, not by the
render: `crates/tine-store/src/query.rs`'s `block_has_reference` asks
`tine_core::reference_evidence` about needles (page names) against the block's text and
parsed refs, and the block-signature bloom is built from the block's **raw text**
(`BlockSignature::of_text`). `at:: 2026-12-14 07:40` contains neither the name
`Dec 14th, 2026` nor a ref shape, so no amount of UI — a `PageRef` badge, a chip, a
link colour — can produce the row.

The want, in the user's words: **see the block in both places** — where it lives, and the
day its timestamp names.

## Decision

**A property whose whole value is an ISO date/time names that day's journal page, and the
block is a Linked Reference of that day.** The block does not move.

- **Only the value shape decides.** `YYYY-MM-DD` or `YYYY-MM-DD HH:MM[:SS]` (the same ONE
  recognizer as the chip, the picker and ADR 0088's day); no schema needed, and a `text`
  value that is not a whole ISO date/time is not a date (`at=text` stays the user's own
  column, ADR 0088).
- **It is a reference, not a mirror.** Nothing is copied and no `tine.*` key is invented:
  the day's references list the block, the block keeps its home page, and the file stays
  byte-identical. ADR 0088's move remains the answer for a journal-homed record whose
  timestamp names another day — the two never apply to the same block.
- **The day's *own* records stay content, not backlinks.** A block that lives on the day
  is excluded from that day's references (OG's self-page rule, kept), so "both places"
  holds for a record homed elsewhere. Whether a day should *also* list its own records is
  a separate, later question. **Resolved by [0091](0091-the-journal-is-the-time-block.md):**
  yes — with 0091 the day is the home of its timed records, and the untimed ones are the
  Notes band of the same list.

## Consequences

- **The rule lives at the reference index**, so every consumer agrees: the day's Linked
  References, reference-filter chips, peek counts and `(page-ref …)` queries all see the
  same row. Two answers for one question is the failure mode this avoids.
- **Costs we accept.** A block's index work grows by one value-shape check per property
  (cheap, and only for the block being examined); a date value in *any* key — including a
  user's own `created:: 2026-12-14` — now counts as a reference to that day, which is a
  deliberate widening of what "reference" means and is why this is an ADR rather than a
  patch. The demo backend and the published static export must answer the same rule, or
  they disagree with the app about the same graph.

# 0095. No gesture of this app places `#tag` in text — a tag is the block's property

- **Status:** Proposed (personal fork; not aimed upstream) — **amends
  [0027](0027-sheets-tags-writeback.md)** (the board's delta) and completes
  [0094](0094-a-panel-tag-is-a-property.md)** (which had left the `#` picker and the board as the
  remaining inline writers).
- **Date:** 2026-12-26
- **Relates to:** [0004](0004-operate-on-the-logseq-format-og-parity.md) (OG format/parity —
  READING a file is unchanged), [0026](0026-sheets-field-schema.md),
  [0027](0027-sheets-tags-writeback.md) (both spellings; the span-guided inline delta),
  [0087](0087-tag-pages-own-their-colour-and-schema.md),
  [0093](0093-a-tag-gives-its-record-its-fields.md),
  [0094](0094-a-panel-tag-is-a-property.md)

## Context

Report: *"I want nothing to place `#tag` in the text."* Three things still did:

- the `#` autocomplete in the block editor **inserted** `#name` at the caret (Logseq's way to
  write a tag into a sentence);
- a sheet tag board's card move rewrote the card's first line (`#from` → `#to`, ADR 0027);
- the `tags::` a gesture wrote stayed **visible** in the raw buffer, so a tag the app applied
  appeared inside the text the person was typing.

The disagreement is about authoring, not format. In Logseq a tag *is* text — `#tag` inline, or
the `tags::` property — and Tine reads both (0027/0087 read the block's tag facet from either).
But with no rule for which spelling the app WRITES, every gesture picked its own, and the one that
ends up inside a sentence is the one nobody can get out of the way. The reporting graph shows it:
two blocks carry `#test` appended by the app (`journals/2026_07_10.md`, `journals/2026_12_08.md`)
with the tag living in their sentences.

## Decision

- **The app writes a tag as the block's own `tags::` property — never as `#tag` text.** ONE
  writer: `writeTagPropertyDelta` (`src/sheet/fields.ts`), the `tags::` sibling of `writeTagDelta`,
  used by all four gestures: the block panel's tags editor, the sheet's tags cell (it opens the
  same editor), the sheet board's card move, and the `#` picker.
- **The `#` picker APPLIES a tag to the block and inserts nothing.** The typed trigger leaves the
  buffer (`cutTriggerText`, whitespace normalized like any tag cut) and the property is written,
  in ONE undo unit (`Block.tsx`'s `tag:apply`), so Ctrl+Z returns the text and the tag together.
  `[[` is unchanged: a page LINK is text by definition.
- **Reading is unchanged.** An inline `#tag` in a file — a Logseq graph, a person's own typing, a
  block written before this — is a tag exactly as before, on every surface.
- **A move takes the source off wherever it lives** (`removeTagAnywhere`): the `tags::` item when
  the block has one, else the inline `#tag`. A board move therefore never leaves both tags on a
  card, and `moveTagOnBlock` does both halves in one undo step.
- **A block's own `tags::` values render as CHIPS on the text's line** — the same chip an inline
  `#tag` renders as (`PageRef … tag`: `#name`, the tag page's colour, click opens it) — so a tag
  never prints as a `tags: A, B` property row. An inline `#tag` stays in the text: no chip is added
  for a tag the sentence already carries. A value that names no tag (`tags:: "a, b"` is literal, or
  empty) keeps its ordinary row, so nothing a person wrote stops being visible.
- **The block's own `tags::` line stays out of the raw buffer** (`editor/tagColumnHide.ts`): the
  panel's tags row and the tag chips are its editors. Two exemptions keep a buffer that has no
  other editor working — the page's own property block (GH #138: its `alias::`/`tags::` lines ARE
  the page preamble) and a block whose content is properties only (a `- tags:: a` block must not
  read as empty and become uneditable).
- `writeTagDelta` stays: it is how an inline `#tag` is REMOVED. Its add half has no caller now — it
  is kept, tested, as the delta API (and `tagRef`'s spelling is what the property writer borrows).

## Consequences

- Nothing this app does can put a tag in someone's sentence again: panel, sheet cell, board move and
  `#` picker all write `tags::`.
- A tag applied this way shows where tags show: the panel's chips, the sheet's tag column, the tag
  page's table, queries — and the block itself shows it as a **chip on the text's line** (OG's
  `block-tags`), the same `#name` chip an inline `#tag` is.
- Costs accepted: a tag can no longer be WRITTEN as a chip inside a sentence (the Logseq idiom
  "met with `#anne`"); `[[anne]]` gives the link instead. A `#tag` already in a file stays a tag and
  is untouched until the person removes it — the panel's × or editing the text — because the app
  never rewrites a sentence on its own.
- **Amends 0027's board delta**: the target is a property, the source is removed from either
  spelling, still one undo unit. **Completes 0094**, which had recorded the `#` picker and the board
  as the remaining inline writers.
- Review findings fixed along the way: a `tags::` item's own spelling survives a removal
  (`[[A B]]` no longer flattens into two tags); the tag index reads `tags::` with the property's own
  reader; a dropped `#` trigger leaves no trailing space (`cutTriggerText`); the picker's item
  builders and the chip's stylesheet live in their own files (`components/blockAcItems.ts`,
  `styles/blockTags.css`), keeping `Block.tsx` and `styles/app.css` inside the production size
  ratchet (`docs/og-size-ratchet.md`).
- Follow-on, not decided here: whether the sheet's *board* and *grid* card faces should show a
  block's `tags::` chips the way the outline does (they group by tags already; a card is not the
  outline).

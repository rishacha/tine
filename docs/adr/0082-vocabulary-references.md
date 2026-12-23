# 0082. Vocabulary nodes are referenced by `((block-id))`, not by page name

- **Status:** Proposed (personal fork; not aimed upstream)
- **Date:** 2026-12-14
- **Relates to:** [0004](0004-operate-on-the-logseq-format-og-parity.md) (operate on the
  Logseq format), [0026](0026-sheets-field-schema.md) (`tine.fields::`),
  [0030](0030-query-view-unification.md) (query owns membership, `tine.view::` owns
  presentation), [0043](0043-canonical-reference-evidence.md) (reference identity).

## Context

The LifeOS model (`.plans/lifeos.md` §11, `.plans/data-model.md`) needs **curated,
finite choices** for fields like an expense's category, a holding's currency, a
workout's exercise, or a lab's unit. A `ref` field should behave like a dropdown —
but the graph is the source of truth, so the "dropdown" must live in the notes, not
in a sidecar database.

Three shapes were genuinely on the table:

1. **A page name as the value** — `category:: Food/Dining Out`. Cheap, but the value
   is text: renaming or moving a choice silently orphans every record, and a typo
   creates a phantom option.
2. **One page per value** — `[[Dining Out]]`. Rename-safe (Logseq renames the page),
   but it pollutes the page namespace with thousands of tiny pages and cannot carry a
   hierarchy or per-choice properties.
3. **Block references to an id-bearing tree** — a *vocabulary page* whose blocks form
   the hierarchy, each node carrying a stable `id::`, and records holding
   `category:: ((id))`.

Tine already has the machinery for 3: authored block identity is read by one
authoritative reader (`src/blockIdentity.ts` `existingBlockId`, format-aware for the
md `id::` trailer and the org `:PROPERTIES:` drawer), the `ref` schema type already
parses (`SCHEMA_PROP_TYPES` in `src/sheet/config.ts`), and references already resolve
to display text throughout the UI. What is missing is only the tree parser, an
id → display-path index, and a picker/renderer for the `ref` cell.

## Decision

We will represent a vocabulary as an **ordinary page of ordinary blocks**, and
reference its nodes by **authored block id**:

- A vocabulary is a page whose blocks form the choice tree. A block carrying an
  authored `id::` is a **node**; a block without one is **transparent** (it cannot be
  referenced, so it is not a node, but its id-bearing descendants still nest under the
  nearest ancestor node).
- A record stores `field:: ((block-id))`. The node's **display path**
  (`Food › Dining Out › Restaurants`) is derived from its ancestors at render time; it
  is never stored.
- Node identity is read through the **one** authored-identity reader
  (`existingBlockId`), never a hand-rolled `id::` scan, so md and org agree and a
  fenced `id::` in a code block is never mistaken for identity.
- The node tree is parsed and indexed by `src/vocab/` (`parseVocabulary`,
  `buildVocabIndex`, `vocabularyFromPage`), which **only reads** — it introduces no
  write path and no new persisted key. All editing goes through the existing guarded
  save (ADR 0012) as a normal `prop:` field write.
- A node is an ordinary block, so it may itself carry properties and tags
  (`tax_pct:: 50`, `symbol:: €`, `type:: Weight`) that downstream formulas `lookup()`.
- A reference to a node that no longer exists renders as an explicit
  `⚠ Missing` state with the raw id and a reassign affordance — never silently
  redirected or dropped (the `data-model.md` rule: a link proves identity, not
  membership).

## Consequences

- **Rename- and reorg-safe.** Renaming "Dining Out" or moving "Restaurants" under a
  new parent updates the display path everywhere, because the stored value is the
  block id, not the text.
- **No namespace pollution, no sidecar.** One page per vocabulary; the choices are
  notes like anything else, and the model adds no second source of truth.
- **Hierarchy and per-choice data come for free** — the tree is the outline, and a
  node's properties are readable by the same field/lookup machinery as any block.
- **Costs we accept:** building the index is a walk of the vocabulary page(s), so it
  is a *view* recomputed from the loaded tree (memoized by callers), never a cache
  with its own invalidation. A duplicated `id::` (a careless copy/paste) is a real
  hazard: the index de-dupes first-wins and the duplicate is a data bug to surface,
  not to hide. Dangling references are *possible* and must stay visible.
- **No new writes, no new persisted format**, so nothing here can bypass the guarded
  save, and the round-trip guarantee (§2.5 of the plan) is untouched.
- Commits the fork to `src/vocab/` as the home for the model, with the `ref` cell
  renderer/editor and the hierarchical picker built on this index in later tasks.

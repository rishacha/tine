# 0086. A `ref` column's vocabulary is declared on the view (`tine.vocabulary::`), and resolution is tri-state

- **Status:** Proposed (personal fork; not aimed upstream)
- **Date:** 2026-12-14
- **Relates to:** [0026](0026-sheets-field-schema.md) (the `tine.fields::` scalar
  grammar), [0030](0030-query-view-unification.md), [0082](0082-vocabulary-references.md)
  (vocabulary references), [0042](0042-one-query-plan-many-frontends.md).

## Context

ADR 0082 made a vocabulary an id-bearing tree and a record's value a bare
`((block-id))`. Two problems were left open, and the first implementation of the
`ref` cell got the second one **wrong**:

1. **The value does not name its vocabulary.** `category:: ((6650b2a4-…))` says which
   node, not which tree. §11.4 says the picker "searches the whole vocabulary tree" —
   so the tree must be identified somewhere. The candidates were: a per-field form in
   the schema (`category=ref:Categories`), which changes the ADR 0026 scalar grammar;
   a graph-global registry; or a property on the view.
2. **Resolution must not depend on the store key.** The first cut resolved the id with
   `node(id)` and walked `parent`. That is wrong on a real graph: `DocBlock.uuid`
   (`crates/tine-core/src/doc.rs:58-65`) is the *runtime/sibling-index* identity —
   "Persisted `id::` is a separate external reference identity" — so the store is
   **not** keyed by the authored `id::`. (It happens to work against the mock backend,
   whose `b()` deliberately keys a block by its `id::`, which is why a dev-mode check
   passes but a disk graph would silently show the raw token.)

A third force: a cell must never *accuse*. If the vocabulary page is simply not
loaded, an empty index must not render every reference as deleted.

## Decision

- **The vocabulary is declared on the view:** `tine.vocabulary:: <page>`, parsed in
  the one config family (`src/sheet/config.ts`, beside `tine.fields::` / `tine.view::`,
  ADR 0026) and exposed as `SheetConfig.vocabulary`. One page per view in this version.
- **Resolution goes through the vocabulary index, never the store key.** The index is
  built by `parseVocabulary`, which reads each node's authored id with the ONE
  authorized-identity reader (`existingBlockId`) — so it works identically on a disk
  graph, a mock graph, and md vs org (the org `:PROPERTIES:` drawer).
- **Resolution is tri-state** (`RefResolution`, ADR 0082 §11.5):
  - `resolved` → render the display path;
  - `missing` → the vocabulary **is** loaded and does not contain the id, so the
    reference is dangling → the visible ⚠ state;
  - `null` → "cannot say" (no vocabulary configured, or its page is not loaded) → the
    raw `((id))` is kept, **never** a false ⚠.
- **One resolver per render**, held in a memo (`vocabRefResolver` via
  `SheetTable`'s `refResolver`), so the index is built once for the whole table rather
  than once per cell.

## Consequences

- **The ref cell works on a real disk graph** — the defect above is repaired — because
  nothing in the path depends on the store key.
- **No new persisted format and no new write path**: one `tine.*` scalar, one derived
  view. Writes still go through the existing guarded field write (`writeField` →
  `setBlockProperty`), so ADR 0012 and the open-world round-trip guarantee are intact.
- **A missing reference is a visible ⚠ with the raw id**, satisfying §11.5's "visible
  errors, not silently redirected", and the tri-state keeps us from inventing failures.
- **Costs and limits we accept:** the vocabulary is per *view*, not per *field* — a
  table mixing unrelated domains needs more than one view for now, and per-field
  vocabulary (`category=ref:Categories`) is a follow-up that would amend ADR 0026. The
  vocabulary page must be loaded for paths (and the ⚠) to appear; auto-loading it is
  future work, and until then an unloaded vocabulary degrades to the raw token, which
  is honest but not pretty. `tine.vocabulary::` is inert until the picker lands.

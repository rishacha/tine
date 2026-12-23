# 0084. `lookup` and rollups read other blocks through the query engine; formulas stay derived and cycle-safe

- **Status:** Proposed (personal fork; not aimed upstream)
- **Date:** 2026-12-14
- **Relates to:** [0020](0020-sync-conflict-merge.md), [0028](0028-sheets-formula-dsl.md)
  (the formula DSL: errors as values, derived never stored),
  [0030](0030-query-view-unification.md), [0042](0042-one-query-plan-many-frontends.md)
  (one query plan, many frontends).

## Context

The shipped formula DSL (ADR 0028) is **block-local**: a block's `tine.formula.*` lines
form a DAG, evaluated with errors as values and never stored to disk. LifeOS needs a
block to read *other* blocks: a holding's price, a category's tax rate, a budget's
actual spend, a meter's previous reading. The plan adds:

```
lookup(tag, match_key, match_value, return_key [, date_key [, direction]])
sum(children, expr)  count(children)  avg(children, expr)
sum_where(pred, expr)  count_where(pred)     # filtered, graph-wide
rate(from, to [, as_of])                     # over #ExchangeRate
```

Three forces make this a real decision:

1. **How to resolve a lookup.** A new maintained index/table (fast, but a second source
   of truth that can drift from the notes) versus resolving through the **existing query
   engine** that already answers "which blocks match this" (ADR 0042).
2. **Time.** Lookups are date-aware (a price *as of* a date; a meter's *previous*
   reading). The result must be deterministic: equal dates must not depend on Map order.
3. **The invariants.** "Derived, never stored" and "errors are values" must survive
   dependencies that now **cross blocks and pages** — and a cycle must not hang the UI.

## Decision

We will resolve cross-block reads **through the existing query engine**, and keep every
ADR 0028 invariant.

- **Resolution.** `lookup` and the `*_where` aggregates resolve via the query engine and
  its worker/query path (`parseQuery` → `queryRun`, as `src/tagTable.ts` already does).
  No new index and no maintained table; the notes stay the only source of truth.
- **Date-aware and deterministic.** With `date_key`, the engine picks the match with the
  greatest date ≤ the reference date; **equal dates are broken by highest file order**
  (never Map insertion order). `direction` `"before"` / `"after"` selects the nearest
  match strictly on that side (the previous meter reading, the previous row).
- **Rollups read direct children only** — the current block's own subtree, O(children) —
  with the existing sum/skip disclosure and a configurable warn above a child count.
  `*_where` extends the same idea graph-wide, bounded and memoised identically.
- **Memoised per (block, formula, data revision).** Results flow through the existing
  memo in `src/sheet/formulaEval.ts` (`createFormulaResultsMemo`, keyed off `dataRev`),
  narrow to touched pages via `applyChangeSummary`, and are projected client-side;
  nothing is re-parsed per call and nothing is cached without a revision key.
- **Cross-block cycles extend the formula DAG** across lookup edges; a cycle is detected
  at bind time and every member evaluates to a `#CYCLE` error (extends ADR 0028).
- **Errors are values**: a missing/ambiguous `rate()` or `lookup` renders a ⚠ chip with
  the message on hover — **never zero**, never thrown, never written to disk.
- **Money** uses exact decimal arithmetic with explicit rounding (`toFixed`, `round(x,n)`);
  float drift must never change a ledger total.

## Consequences

- **Lookups become the keystone** the plan claims: portfolio value, budget actuals,
  utility consumption, and lab conversions are one mechanism reading the notes, not four
  features with four caches.
- **No drift.** Because nothing is materialised, a rename or edit is reflected on the next
  evaluation; there is no reindex step to forget.
- **Costs we accept:** a lookup's dependencies cross pages, so a row's value may require
  reading pages beyond the current one — a bounded cost paid through the query path and
  narrowed by the revision-keyed memo, and the reason the heavy expansion runs in the
  worker. Evaluation cost grows with lookup fan-out; the child/row bounds and the warn
  thresholds keep a pathological table from freezing the UI.
- **Determinism is a contract**, tested: equal-date matches resolve by file order, so the
  same graph yields the same number on every device.
- Commits later phases to `src/sheet/formula/functions/` as the home for these functions,
  registering through the `evaluate` dispatch (or a new dispatch module it calls) rather
  than editing the 515-line `eval.ts` in place.

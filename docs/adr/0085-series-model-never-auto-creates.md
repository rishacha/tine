# 0085. Recurring entities produce virtual occurrences and are never auto-created

- **Status:** Proposed (personal fork; not aimed upstream)
- **Date:** 2026-12-14
- **Relates to:** [0004](0004-operate-on-the-logseq-format-og-parity.md) (Logseq format
  and repeaters), [0007](0007-data-safety-invariants.md), [0012](0012-save-watch-edit-coherency-protocol.md)
  (the one guarded save), [0084](0084-lookup-and-rollup-semantics.md).

## Context

Users want recurring entries — rent, subscriptions, a monthly bill. The on-disk
Logseq format already carries repeaters on a `SCHEDULED:` line (`+1m`, `.+1m`, `++1m`),
which today mean task-completion behaviour, not "generate a transaction".

The obvious implementation is to **materialise** the recurrence: a rule that writes a
real block every period. That is exactly the hazard plain-text accounting names —
auto-generated "periodic transactions" silently inflate ledger totals, and there is
then no clean way to tell a plan from a fact. The alternative (a separate recurring
database) contradicts the model: the recurring thing is a note like any other.

Two more forces matter: recurring writes are the highest-risk path for a personal
graph (they touch real journal files on a timer), and two windows must not double-post.

## Decision

We will treat a **Series** as an ordinary block that produces **virtual** occurrences
and never writes on its own.

- **A Series is a block with `SCHEDULED:` + a repeater.** The existing repeaters are
  reused (`+`, `.+`, `++`), extended with an optional weekday list
  (`+1w Mon,Wed,Fri`). Task-completion semantics of those repeaters are unchanged — the
  Series model only *reads* the repeater to place virtual occurrences on the calendar.
- **Virtual occurrences are computed, not stored.** They exist only in the calendar's
  expansion (to a configured horizon) and render distinctly (dashed, ⟳).
- **Occurrences are posted explicitly.** "Post" creates **one** new block in the
  occurrence's journal (created lazily if absent), copies the relevant properties
  (`amount::`, `category::`, …), adds `series:: ((series-id))` as a backlink, and — for a
  `.+` repeater — advances the series block's `SCHEDULED:` date. The whole operation is
  **one undo step** through the existing guarded save (ADR 0012).
- **Ledger integrity.** Virtual occurrences are **excluded** from aggregates, reports,
  and ledger totals. Only posted (concrete) blocks count: a virtual occurrence is a
  *plan*, a posted one is a *fact*, and the two are never summed.
- **Idempotency and concurrency.** Posting the same series+date twice is refused (or
  offered only as an explicit duplicate); two windows are serialised by the page's
  base-revision check, so a stale post fails with `stale` rather than silently
  double-writing. **No automatic posting anywhere.**

## Consequences

- **Totals stay honest.** A recurring expense cannot inflate a ledger total by existing;
  only posts move the numbers, which is the property plain-text accounting protects.
- **Recurrence is visible without inventing data**, and the rule round-trips to plain
  text because it *is* the OG repeater syntax — nothing is hidden in app state.
- **The highest-risk write path stays manual and guarded**: posting is a user action that
  goes through the same flush/lock/revision-check as any other edit, so a crash or a
  second window cannot produce a phantom transaction.
- **Costs we accept:** the user must post (a deliberate trade against convenience);
  expansion to a horizon is work the calendar must budget (done in the worker), and a
  posted block is linked by `series::` rather than being the same object, so "the series"
  and "its posted occurrences" are related by reference, not identity.
- Commits the fork to `src/calendar/recurrence.ts` (expansion) and
  `src/calendar/posting.ts` (the one guarded post), and to **`tine.series::`** as the
  backlink key that references the offering block. (The LifeOS plan §10.3 spells this
  `series::`; the repo's property-key ratchet — `src/tinePropertyKeys.ratchet.test.ts`
  — requires Tine-authored keys to be `tine.*`, so the key is `tine.series::`.)

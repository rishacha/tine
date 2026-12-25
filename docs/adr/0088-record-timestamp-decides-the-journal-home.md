# 0088. A record's timestamp decides its journal home — by moving the one block

- **Status:** Proposed (personal fork; not aimed upstream). **Broadened by
  [0091](0091-the-journal-is-the-time-block.md)** — the day is now the single physical home
  for every timed root block, not only a record already in a journal.
- **Date:** 2026-12-15
- **Relates to:** [0087](0087-tag-pages-own-their-colour-and-schema.md) (a tag page is its
  class's table), [0085](0085-series-model-never-auto-creates.md) (nothing is created
  automatically), [0007](0007-data-safety-invariants.md),
  [0012](0012-save-watch-edit-coherency-protocol.md) (the one guarded save).

## Context

`.plans/lifeos.md` §2.4 says records live on a real page — "expense/workout blocks live
in journal pages (by date) … the tag table *collects* them; the block never leaves its
home" — and §2.1 says a record's timestamp is `at:: YYYY-MM-DD HH:MM[:SS]`, declared by
the class as `at=date`/`at=datetime`.

Two halves of that promise were missing. The tag page's table (ADR 0087) creates a new
row in **today's** journal, so a record whose timestamp names *another* day is filed
under the wrong day; and a `datetime` property's picker had no clock-time control at all
(the calendar row showed one for `SCHEDULED:`/`DEADLINE:` only), so the seconds the format
admits could not be entered.

For the day there were two candidate designs, and the difference is whether a record can
exist twice: mirror the block into the day's journal (two blocks, two truths, drift), or
move the one block. The model is explicit — one block, one source of truth (§2.4, §2.5).

## Decision

**The timestamp names the record's home day, and the one block moves there.**

- **The key is the class's, the type decides.** `at` is a record's timestamp only when a
  tag the block carries declares it `date` or `datetime`; `at=text` is the user's own
  column and changes nothing. The day is read through the ONE ISO recognizer
  (`src/sheet/typed.ts`, which now also accepts optional seconds).
- **The write door is the trigger.** `writeField`'s `prop:` branch calls
  `rehomeRecordToTimestampDay`, so the panel, the sheet cell and the date picker behave
  identically, and no control re-implements the rule.
- **Scoped to journal-homed records.** A block on a domain page (inventory, loan, trip)
  keeps its home: only a record that already lives in a journal day re-homes to another
  day. **Amended by [0091](0091-the-journal-is-the-time-block.md):** this scope is lifted —
  the day is the single physical home for every timed **root** block, so a domain-page
  record re-homes too (a nested child stays with its parent). The anchor is generalized from
  a class-typed `at` to the fact-day spine (`at` → `start` → `date` → created day).
- **The day's real file is read before it is written** (`admitPageFile`, the door capture
  and carry already use): a missing day is synthesized from `emptyPage`, an existing one
  is loaded, and a page holding the name with unsaved work refuses the move instead of
  swallowing it.
- **One guarded transaction, and it is visible.** The move runs through `moveBlock`
  (conflict check, one undo entry, one transfer) and toasts the destination, because a
  block leaving the page on screen is something the user must see rather than discover.
- **Never a second copy, and no new key.** Nothing is mirrored and no `tine.*` property is
  invented: the record's tag chip opens its class's table (ADR 0087) and the table's
  `page` column opens the record's home.

## Consequences

- **The tag page stays a pure view** of blocks homed elsewhere, which is what makes the
  model file-native: the journal page holds the record, the tag page collects it.
- **Facts keep their day**: an expense entered today for a ticket from yesterday ends up
  in yesterday's journal, and every day-based query, chart (§13) and roll-up follows.
- **Timestamps get the resolution the format admits**: `YYYY-MM-DD HH:MM:SS` for a
  `datetime` property, while a planning timestamp keeps OG's `HH:MM` on its
  `SCHEDULED:` line (seconds are OG's to drop, not ours to invent).
- **Costs we accept.** Setting a timestamp is now a *moving* action, so a record can leave
  the page the user is looking at — mitigated by the toast and the single undo step; the
  move needs the target day to be loadable, and a conflicted or read-only target refuses
  rather than half-moving. A record deliberately kept on a domain page is now re-homed by
  [0091](0091-the-journal-is-the-time-block.md) — that *is* the explicit gesture — while a
  nested child keeps its parent's page.

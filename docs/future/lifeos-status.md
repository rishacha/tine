# LifeOS Phase 0 — spikes, findings, and the frozen touch list

Date: 2026-12-14 · Scope: [lifeos.md](lifeos.md) §15 Phase 0 (tasks 0.1–0.5).
Everything below is read off this tree at commit `a53ee341e`; the size-ratchet
baseline is `2d0349368` (the `og-enforcement.mjs` `BASE`).

---

## The model — the journal is the time block (ADR 0091)

Date: 2026-12-23 · Decision recorded in the new **ADR 0091**, which broadens **0088** and
extends **0089**. A block's place in time is one fact — its **home day** — and the journal
day page is the one time container that holds it:

- **Two faces:** the Outline (markdown, the file, the source of truth) and a **Day view**
  (the same blocks on the clock, editable in place). One axis splits it: does the block
  carry a clock time? Timed → the hour grid; untimed → the **Notes** band.
- **Three presence modes:** *home* (lives there) · *projection* (reference / ⚑ / calendar) ·
  *instance* (a posted occurrence, a completion log). **A due date is a projection, never a
  second block** — two blocks are correct only for a new *fact* (ADR 0085).
- **Three orthogonal, domain-blind questions:** *When* (the home day) · *Repeat* (a Series →
  linked instances) · *Span* (`start`→`end` → projections). The same three answer expenses,
  workouts, labs, events, tasks, bills — no domain is special-cased.
- **The calendar is an editing surface:** click an empty slot → create + focus the inline
  editor; click a chip → edit inline (navigate moves to a separate affordance, per the
  click-before-dblclick trap); editing the time re-slots (a minimal `at::` write).

**This supersedes** §2.4's "inventory/loan blocks may live on a domain page" and lifts
ADR 0088's "scoped to journal-homed records" limit — the day is the single physical home for
every timed **root** block (a nested child keeps its parent's page).

**Shipped (this work):** the `recordHome` generalization — the fact-day spine (`at` →
`start` → `date`), the journal-only scope lifted, and the **root-only** rule (a nested
child keeps its parent's page) — and the journal **Day view**: an
**Outline / Day / Week / Month** toggle
on a single journal page (`src/components/PageBody.tsx` + `src/calendar/journalView.ts`),
where the Day face (`src/calendar/JournalDayCalendar.tsx`) renders the day's items as ONE
day of the week face — the page's OWN blocks (`pageDayEvents`, `src/calendar/collector.ts`)
**unioned with the graph's projections onto that day** (`eventsByDay` over the same
`createGraphCalendar` pipeline the Week/Month faces read), one chip per block — timed blocks
on the hour line, untimed ones (with or without a date, and a member whose date names
another day) in the **Notes** band — reusing the calendar's drag/resize. A block that is
**due** on a day is drawn there too, as the projection it is: a bar at the deadline's own
time, else an untimed mark — never grabbed, since a drag there would rewrite the plan. Below
the grid the day's blocks render as a **real editable outline** (`BlockList`), and a click on an
empty slot **creates a block at that time and focuses its editor** (`createSlotBlock` /
`slotBlockMarkdown`, `src/calendar/create.ts`) — no form, so the click truly starts typing. A
click on a **chip**
the page holds edits that block's text in the list (a modifier navigates), so the calendar is
where you type — a chip projected from elsewhere opens its block instead. The calendar chunk
loads only in a calendar face, and `wc -l Page.tsx` is unchanged
(the seam moved the outline render into `PageBody`).

The **Week** and **Month** faces followed (`src/calendar/JournalCalendar.tsx`): the toggle
now offers **Outline · Day · Week · Month**, and the two graph-wide faces draw the *panel's
own* grid — **anchored at the page's own day** (open 2026-12-15, choose Week, and that week
appears), with period stepping, a Today jump, the per-source chips, a "you are here" ring on
the page's day while it is on screen, drag/resize, and quick-create on an empty slot. They
read the graph's events through **one** pipeline (`src/calendar/graphEvents.ts`,
`createGraphCalendar`), which the sidebar `CalendarPane` now consumes too — so a month on a
page and the same month in the sidebar cannot disagree, and the panel's duplicated
config/query wiring is gone (the panel shrank 256 → 211 lines). A chip there **opens** its block rather
than editing it, because that block lives on another day; the Day face is where the text of a
block the page HOLDS is typed (a chip it does not hold opens its block there too). `WeekView`
now derives its column count from the days it draws (`--calendar-cols`), which also gives a
weekends-off week five columns instead of seven with two blank ones.
The face set (Day / Week / Month over journal `scheduled`/`deadline` plus custom queries)
is the same shape the reference Logseq calendar plugins settled on — arrived at from the
same plain-text data, with no plugin and no second store.

**Still open:** the `created` tier is inert until ADR 0090 supplies `created_at`; a
fact-time move fires from the `writeField` door (a pre-existing block re-homes when next
edited, not on load — a reconcile pass is later); chips in Week/Month open their block
rather than editing in place; intermediate days of a span are drawn but not yet
individually backlinked; and the journal page's **agenda** (`TodaySections` → `agendaTql`,
`src/ui.ts`) still asks for `scheduled`/`deadline` and renders only under TODAY's journal —
so a record whose only date is `at::` can never appear in it (the core TQL vocabulary is
`scheduled`/`deadline`/`created_at`/`last_modified_at`, with no `at`). That is exactly why a
day's own records show on the Day face and in that day's Week/Month column while the agenda
beside them stays empty.

---



## 0.1 — The tag-table / typed-block path, end to end

**CONFIRMED.** The chain is:

1. `src/tagTable.ts` `createTagTableResource(name)` runs `backend().parseQuery('(tag "X")', "macro_query")`
   then `queryRun(...)`, and yields `{ groups: RefGroup[] }`. So a tag page's table
   **is a query over the tag** (ADR 0030: the query owns membership).
2. `src/components/SheetTable.tsx` renders the rows and reads the schema from
   `tine.fields` — `blockProperty(ownerId, "tine.fields")` for a block home, or
   `readPageProperty(schemaPage, "tine.fields")` for a page home.
3. The **ONE** `tine.*` reader is `src/sheet/config.ts`: `sheetConfig(props)` and
   `sheetConfigFromRaw(raw, format)`, which calls `facetsOf(raw, format).properties`
   (never a second `key::` scanner — the file says so in a comment).
4. Field ids/values are owned by `src/sheet/fields.ts`:
   `FieldId = state | priority | scheduled | deadline | tags | page | prop:<name> | formula:<name>`,
   with `readField`, `writeField`, `fieldValueFromFacets`, `groupKeyForBlock`.
   `parseFields` (config.ts) already accepts a `ref` type — `SCHEMA_PROP_TYPES`
   includes `"ref"`, so `category=ref` **parses today**. Only the *renderer/editor*
   for a `ref` cell is missing.

**Finding (a real correction):** `tine.tag-table::` is **inert** — no `src/` file
reads or writes it (grep hits are only the `.tag-table-toggle` *CSS class* and the
`"tag-table"` owner label in `tagTable.ts`). §3.1 lists it as if it worked. Phase
1.1 must either wire it or drop it from the plan.

## 0.2 — The formula evaluator's extension points

**CONFIRMED, with the plan's guessed paths corrected.**

- `src/sheet/formula/` holds `lexer.ts`, `parser.ts`, `encode.ts`, `deparse.ts`,
  `eval.ts`, `value.ts`, `index.ts` (the barrel). Only the barrel is public:
  `decodeFormulaExpr, encodeFormulaExpr, formulaNameValid, astToExpr, evaluate,
  parseFormula` + types `Ast, BinaryOp, LiteralValue, ParseResult, UnaryOp,
  DurationUnit, FormulaValue`.
- There is **no `functions/` directory** → `src/sheet/formula/functions/` is clear
  to create (plan §17 correct). New functions register through the `evaluate`
  dispatch in `eval.ts`, or a new dispatch module it calls (prefer the latter —
  `eval.ts` is 515 lines, 985 to the 1500 limit).
- The plan's `src/sheet/formula/types.ts` **does not exist**; the value types live in
  `value.ts` (`FormulaValue`, `DurationUnit`). The plan's target list already names
  `value.ts` — good.
- **Memoisation is not in a `formulaMemo.ts`.** It is `src/sheet/formulaEval.ts`:
  `computeFormulaResults`, `createFormulaResultsMemo`, `createFormulaFilterMemo`,
  `filterFormulaRows`, `evaluateFormulaForRow`, `formulaValueText`,
  `liveFormulaRowNode`. It keys off `src/dataRevision.ts` (`dataRev` / `bumpDataRev`)
  and narrows with `applyChangeSummary` (`src/changeSummary.ts`); the graph epoch is
  `graphSession`'s `bumpGraphEpoch`. Evidence: `src/sheet/formulaMemo.test.ts`
  imports all of these **from `./formulaEval`**.

Consequence: a new `lookup()`/rollup must return through this same memo (one
evaluation per row per `dataRev`), never re-parse per call.

## 0.3 — Right-sidebar mount seam and the real ratchet headroom

Limit is 1500 production lines; a file **already** over the baseline may not grow.

| file | baseline (`2d0349368`) | current | headroom |
|---|---|---|---|
| `src/ui.ts` | 1533 | 1525 | **8** — already oversized; may grow to ≤1533 |
| `src/components/RightSidebar.tsx` | 359 | 590 | 910 |
| `src/App.tsx` | 1075 | 1401 | 99 |
| `src/sheet/config.ts` | 187 | 242 | 1258 |
| `src/sheet/fields.ts` | — | 426 | 1074 |
| `src/sheet/formula/eval.ts` | — | 515 | 985 |

- The seam: `src/ui.ts:922 export type SidebarItem = SidebarPage | SidebarBlock;`
  and `SettingsTabId` at `src/ui.ts:1410`. `RightSidebar.tsx` renders `SidebarItem[]`.
- `src/ui.ts`'s 8-line slack **is** the plan's "8-line headroom" — real, but tiny.
  A third `SidebarItem` member (plus keying/serialization) is the wrong shape; prefer
  the agent plan's pattern: a **separate, lazily-imported panel/route**, mounted with
  a few lines in `App.tsx` (99 headroom) and one `RightSidebar.tsx` action (~3 lines).

Two guards constrain every new file:
- **I-11** (`src/document/boundary.guard.test.ts`): code outside `src/document` may
  import the document **folder index only** — never `src/document/**` submodules,
  never `doc`/`setDoc`. (Tests are exempt; `production()` skips `.test.` files.)
- `src/tinePropertyKeys.ratchet.test.ts`: it counts **pass-through property-write
  sites per file exactly**. Any new file that calls `setBlockProperty(id, userKey,…)`
  must be added to that test's `PASS_THROUGH` map, or it fails.

## 0.4 — Leaflet + uPlot lazy chunks

**NOT DONE.** Neither dependency is installed (`package.json` has no `leaflet` /
`uplot`), so there is nothing to measure yet. This needs a dependency decision first
(vendored and lazily `import()`-ed, offline-safe, no CSP change — note
`src/csp.guard.test.ts` and `scripts/check-wasm-pin.mjs` police the CSP, and a new
external origin must clear that guard). Left open; no sizes recorded.

## 0.5 — ADRs

- **0082** (vocabulary references) — written this phase.
- 0083 view-set extension (chart/calendar) · 0084 lookup/rollup semantics ·
  0085 the Series/posting model — next, before their phases.

---

## Corrections to the plan's file assumptions

These keep §17 honest:

- **`src/sheet/cells/*` does not exist.** Cells live in `src/sheet/cellPresentation.ts`,
  `tableFields.ts`, `typed.ts`. The `ref` cell renderer/editor should be a **new**
  module (e.g. `src/vocab/refCell.tsx`) hooked from the presentation seam — not an
  "extend `src/sheet/cells/*`".
- `src/sheet/formula/types.ts` → **`value.ts`**; no `functions/` dir (free to create).
- `src/sheet/config.ts` headroom resolves to **fine** (~1258).
- **`tine.tag-table::` is inert today** (see 0.1).

## Delivered in this phase (first Phase 1 code)

Tasks **1.2 + 1.3**: `src/vocab/parser.ts` (pure vocabulary tree parser; authoritative
identity via `existingBlockId`; label via the one lsdoc parse) and `src/vocab/index.ts`
(id → node / path, hierarchical search, and the `vocabularyFromPage` store adapter
through the document index). 25 tests, `tsc --noEmit` clean, and the I-11 boundary,
property-key ratchet and size ratchet all green.

## Frozen touch list (existing files)

| file | change | lines |
|---|---|---|
| `src/components/RightSidebar.tsx` | one panel action | ~3 |
| `src/ui.ts` | **≤8** total (already oversized) | ≤8 |
| `src/sheet/config.ts` | parse `tine.chart.*` / `tine.calendar.*` | ~20 |
| `src/sheet/formula/eval.ts` | register new functions (or a new dispatch module) | ~20 |
| `src/App.tsx` | panel mount seam | ≤5 |

---

## Phase 1.4 additions (ref cell)

- **`src/vocab/` is split by the I-11 cycle rule.** `src/document/model.ts` imports
  `src/sheet/config.ts`, so anything on that path must not import `../document` back.
  Therefore `src/vocab/index.ts` is **pure** (imports only `./parser` + `./refValue`)
  and the store adapters (`vocabularyFromPage`, `documentPathOf`) live in
  **`src/vocab/live.ts`**. `src/sheet/cellPresentation.ts` may import `refValue`
  (pure) but must never import `vocab/live`.
- **`SheetTable.tsx` is NOT frozen.** It is 1499 lines against a **1682** baseline
  (already over 1500), i.e. ~183 lines of slack before the ratchet fires — it *can* be
  edited if a later task needs it. (`ui.ts` is the opposite: over the limit, 8 lines.)
- **`CellView` values are serialized to Rust.** The static/publish path is
  `exportSheets` → `backend().publishQuery(request, fingerprint, sheets)`, so
  `CellView[]` → HTML rendering lives **in Rust** — a new `CellView` variant is a
  cross-language change. The `ref` cell resolves to the existing `inline` variant at
  the live call site (the static export keeps the raw token, unchanged). The `⚠ Missing`
  state (§11.5) will need a variant (or a Rust arm) when it lands.
- **`tine.series::`, not `series::`.** The plan §10.3 writes the Series backlink as a
  bare `series::`; the property-key ratchet requires `tine.*`, so the key is
  `tine.series::` (recorded in ADR 0085).

### Delivered in Phase 1.4

`src/vocab/refValue.ts` (`parseBlockRefValue` / `formatBlockRefValue`), `documentPathOf`
in `src/vocab/live.ts`, the optional `resolveRef` hook in `cellPresentation.ts`, and the
live wiring in `src/components/SheetFieldValue.tsx`. 39 node tests + 14 render tests
pass; `tsc --noEmit` clean; I-11 boundary, property-key ratchet and size ratchet green.

---

## Phase 1 status (what is done / what is left)

**Done — the vocabulary model + a working `ref` cell (ADR 0082, ADR 0086).**

- Tasks **1.2 / 1.3**: `src/vocab/parser.ts` (tree parser, authored ids via
  `existingBlockId`, transparent id-less blocks) and `src/vocab/index.ts` (pure index:
  path + ranked search).
- Task **1.4**: the `ref` cell renders a display path, wired through `SheetTable` →
  `FieldCell` → `FieldValueView` with **one memoised resolver per table**.
- Task **1.7 (the ⚠ half)**: `RefResolution` is **tri-state** — `resolved` / `missing`
  (⚠ + raw id) / `null` = cannot-say (raw token, never a false ⚠).
- **The real-graph defect is fixed** (ADR 0086): resolution goes through the
  vocabulary index keyed by the AUTHORED id, not `node(id)` — `DocBlock.uuid` is the
  runtime id (`doc.rs:58-65`), so the old path could only ever work on the mock.
- New config: `tine.vocabulary:: <page>` on the view (`SheetConfig.vocabulary`).
- Demo: mock page **"LifeOS Demo"** (kept to mock.ts's 18-line ratchet slack).

**Done — the picker (tasks 1.5 / 1.6).**

- `src/vocab/Picker.tsx` + `pickerModel.ts` (+ `picker.css`): a hierarchical
  autocomplete over the vocabulary index. It shows each node's ancestor path (so two
  "Restaurants" under different parents are distinguishable), marks the value the cell
  already holds, and is keyboard driven (↑/↓/Enter/Esc) as well as clickable.
- A `ref` cell **opens the picker on a single click** — `ref` was removed from
  `inlinePropEditor`, so the cell is no longer a `((id))` text input. The pick writes
  `formatBlockRefValue(id)` through `writeFieldVisibly`, the one guarded field write.
- Messages are cataloged, not literals: `sheet-ref-picker-label|search|empty` in **both**
  `en` and `zh-CN`. The i18n literals ratchet rejects hardcoded UI text and
  `zh-CN.test.ts` requires a translation for every source message, so
  `scripts/i18n-gen.mjs` was re-run (regenerates `messages.gen.ts`) and
  `scripts/i18n-accept.mjs zh-CN …` recorded the source hashes.
- The picker is portalled through `FloatingPortal` (the portal-boundary guard passes) and
  is a transient layer, so it added **no** command, menu row or chrome-at-rest control —
  the UI census budgets are unchanged.

**Done — the reassign affordance (the rest of 1.7).**

- The ⚠ a `ref` cell shows when the vocabulary is loaded and lacks the id is now
  **actionable**: opening the picker on such a cell offers `sheet-ref-picker-reassign`
  ("Also update N other row(s) with this reference"). It is **opt-in** (unticked by
  default), so an ordinary pick still touches only the cell you clicked.
- `SheetTable`'s `refBulk(field, raw)` finds every row in the table holding the SAME
  dangling raw and applies the new id to all of them in **one undo unit**
  (`withUndoUnit("sheet:reassign-reference", pages, …)`) through `writeField` — the
  ordinary guarded field write, no new write path. Rows are matched by write target
  (`resultWriteTarget`), so a query draft never mis-targets a block.

**Finding — 1.8 was already shipped, so nothing was written for it.** `SheetTable`
already marks an undeclared column (`classList` sets `sheet-col-stray` whenever a schema
home exists), `.sheet-field-header.sheet-col-stray` is styled at `src/styles/app.css:6063`,
the header already carries the `+Add column` control, `tableFieldOrder` already orders
declared → formulas → observed (first-seen), and `SheetTable.test.tsx:582` already asserts
the exact header order and the stray mark. §1.8 is the shipped sheets substrate, and its
"surprise-proof test" already exists — duplicating it would have been the wrong move.

**Left in Phase 1.**

- **1.9** the full workflow pass on a real graph copy (the ref cell, the picker and the
  reassign each have render tests now; the end-to-end copy test is still owed).
- **1.10** task kanban: the `tine.group-by::` picker plus column counts / a WIP chip over
  tasks (the `board` view itself is shipped, ADR 0027).

## Phase 2 — started

**2.5 done — `sln`, `pow`, `coalesce`, `round(x[, n])`** in the new
`src/sheet/formula/functions/finance.ts` (the file the plan names), routed from
`evalCall` in `src/sheet/formula/eval.ts` by a `FINANCE_FUNCTIONS` set. Decisions worth
knowing before building on them:

- **Every failure is a value** (§9.6): arity, type, zero life, non-integer places, and a
  non-finite result (`Infinity`/`NaN`) all come back as an error VALUE — a ⚠ chip with
  the message — so a formula can never put `NaN` in a column or throw out of a render.
- **`coalesce` does not swallow errors.** It returns the first non-`null` argument and
  passes an error through, so a broken `a` surfaces instead of being masked by the
  default `b`. Its real use — `coalesce(<property>, 0)` — works because an unread
  property already reaches the evaluator as null, not as an error
  (`fieldValueToFormulaValue` returns `nullValue()` on a null read,
  `src/sheet/formulaEval.ts:95`, pinned by `formulaEval.test.ts`).
- **`round` is the money primitive** (§9.7): binary drift is cleared with
  `toPrecision(15)` before rounding (`round(1.005, 2)` is `1.01`), negative places divide
  then multiply back by an integer step so `round(1234.5, -2)` is exactly `1200`, and
  places are bounded to ±100. Exact-decimal *ledger* arithmetic is still 2.7.
- `docs/FEATURES.md`'s stdlib list was updated in the same change.

**2.1 done — a date minus a date is a duration with exact accessors.** `spanDuration`
(`src/sheet/formula/value.ts`) adds optional `fromMs`/`toMs` to the duration variant (the
two UTC calendar millis); `evalBinary`'s `-` branch produces it. `MEMBER_TABLE` gains a
`duration` entry: `.seconds/.minutes/.hours/.days/.weeks` read the exact span (truncated)
or convert a literal, and `.months/.years` read **real calendar months**
(`calendarMonthsBetween`), not 30-day blocks. A literal duration in `M`/`y` has no fixed
length, so asking it for a day/week count **errors** rather than guessing. `deepEqual` now
compares a span's endpoints. One existing test changed deliberately: the binary-coercion
matrix pinned `date - date` as an **error** — exactly what 2.1 makes legal — so its
`shouldSucceed` gained `date/date`. `docs/FEATURES.md` updated. `npx vitest run
src/sheet/formula` → **95 passed** (eval.test.ts 25, +6); `npx tsc --noEmit` 0.

**2.2 done — `lookup(tag, key, value, returnKey [, dateKey])`.** New
`src/sheet/formula/functions/lookup.ts` (pure `applyLookup`) + a ctx seam:
`FormulaEvalContext.lookupRows?: LookupSource` (`eval.ts:22`), dispatched in `evalCall`
beside the finance handlers. It matches records **by tag** (case-insensitive, leading `#`
optional) whose `key` equals `value`, returns `returnKey`'s value, and with `dateKey`
prefers the **most recent** dated candidate (an undated candidate is skipped — it cannot be
ordered). **No match is `null`; a context with no rows is an error, never a silent empty
answer.** Wiring: `formulaEval.ts`'s `rowsLookupSource(rows)` exposes each row's tags +
fields through the *same* readers a formula uses, so a lookup can never disagree with a
column; `createFormulaResultsMemo` and `createFormulaFilterMemo` pass it, so both a column
and a `tine.filter` can look up. Tests: `functions/lookup.test.ts` (7, pure) + two
evaluator-level tests in `eval.test.ts`. **Honest limit:** the source is the *table's own
rows* — a lookup can reach records in the same result set (e.g. a `#Price` row beside a
holding), not another query's records; cross-view resolution needs a broader source and is
follow-up, not a claim this makes.

**2.3 done — rollups `sum(children, expr)`, `avg(children, expr)`, `count(children)`.**
New `src/sheet/formula/functions/rollup.ts` (`reduceChildValues`) + a ctx seam:
`FormulaEvalContext.childFields?: () => readonly ((name) => FormulaValue)[]` (`eval.ts:22`),
dispatched in `evalCall` as `evalRollup`. The first argument must be the **bare `children`
keyword** (checked on the AST, not evaluated); the expression then runs **once per child in
that child's own field context** — which is why a rollup cannot be a value-only handler like
the finance functions. Reduction rules: a `null` child contributes nothing (missing ≠ zero),
an `error` child **fails the whole rollup** (never silently dropped), a non-numeric child is
an **error** (never coerced); `sum` of none is `0`, `avg` of none is `null` (no division by
zero). Wiring: `formulaEval.ts`'s `childFieldsForRow(row)` reads a **live** row's children
from the document store by id, and a **dto-only** row (static export / windowed query) from
the DTO's own children — so a rollup never reads a different block than the row it belongs
to. Tests: `functions/rollup.test.ts` (6, pure) + 4 evaluator tests in `eval.test.ts`.
**Honest limit:** direct children only; recursive/descendant rollups are follow-up (§8.4
says v1 is direct children).

**2.6 done — cross-block cycles join the formula DAG.** Every chain entry is now
`blockId::name` (`eval.ts` `evalFormulaRef` + `FormulaEvalContext.blockKey`), so a lookup
that reads **another block's derived field** cannot collide with a same-named formula in
this block. A lookup may now name a derived field with the `formula:` prefix
(`rowsLookupSource(rows, { formulas, now })` → `derivedLookupField`, `formulaEval.ts`), and
that evaluation re-enters `evaluate(ast, ctx, chain)` carrying the caller's chain; the
repeat is caught wherever it closes, so **a cyclic pair renders ⚠ on both** and recursion
is bounded twice (the key repeat and the existing 128-deep cap). The in-block message is
unchanged — `cycleEntry` strips the current block's own prefix, so "a -> b -> a" still
reads exactly as before (asserted). **Trap found:** `fieldIdForName` maps anything it does
not know to `prop:…`, so `formula:y` became `prop:formula:y`; the derived check must be on
the *name*, never the mapped id. Also: formula references are spelled `formula.y` in an
expression — bare `y` is a stored field. Tests: 3 in `formulaEval.test.ts`.

**2.4 done — `rate(from, to [, as_of])`.** `src/sheet/formula/functions/rate.ts` selects
the `#ExchangeRate` record for the pair with the **greatest `as_of` ≤ `as_of`** (latest
when omitted), ties by source order (ADR 0084), never inverting a missing pair, never a
zero — a pair with no record is a visible error naming the pair and date. It reads the
same `LookupSource` seam `lookup` does (`applyRate(values, source, chain)`), so it is live
wherever a sheet supplies rows. Tests: 11. **Honest limit:** the graph-wide
`#ExchangeRate` source (records on their own page, read by a table of expenses) is the
SAME follow-up as `lookup`'s cross-view source — the seam is in place, the graph query
that fills it is not.

**Phase 3 calendar — the panel and the month view are IN (3.1–3.5, 3.10, 3.12).**
`src/calendar/` (all new files, so app.css and `ui.ts` do not grow):
- `panel.ts` — `calendarPanelOpen`/`toggle`/`close`, the `agent/panel.ts` shape.
- `dates.ts` — the day frame is `journal.ts`'s own `yyyymmdd` key (`localDayKey`), so the
  calendar and the journal cannot disagree about which day a date names; `monthGrid`
  always returns 6×7; month/weekday NAMES come from `Intl` (the platform's), never the
  message catalog.
- `collector.ts` — pure: a row is filed by `at::` → `scheduled` → `deadline` → `date`
  (planning facets read through `isoDatePrefix`, since OG appends a day-name tail);
  `end::`/`to::` make it a span (clamped forward); **an undated row is OFF the calendar,
  never an invented day**; one block is ONE item however many sources find it; sorting is
  (start, title, id) — never map order.
- `CalendarItem.tsx` / `MonthView.tsx` / `CalendarPane.tsx` / `calendar.css` — the chip
  takes its colour from `tagColorStyle` (ADR 0087's one colour source) and its click goes
  through the sheet's own `openQueryResult`, so shift/ctrl/meta reach a tab or the
  sidebar; a day's number opens that day's journal page; a day caps at `CHIPS_PER_DAY`
  chips and counts the rest.
- `App.tsx` — +2 lines of registration: a `lazy(() => import(...))`, one toggle button
  beside the agent one, and a `<Show><FailureBoundary><Suspense>` mount. **Not** a third
  `SidebarItem` (ADR 0083 / the `ui.ts` ratchet). The seam is now a tested architectural
  fact: `CalendarPane` joined `REQUIRED_SEAMS` in `failureBoundarySeams.guard.test.ts`.
- Data path: each source runs `parseQuery` → `queryRun` (the `tagTable.ts` shape) with
  `referenceRevision(() => referenceKey("calendar", "sources"))` re-reading on change;
  rows come from `sheetSourceRows`, so the calendar reads the SAME rows a table beside it
  would (ADR 0030). A source that cannot answer is SHOWN (`calendar-source-failed`), never
  hidden. `referenceKey`'s union gained `"calendar"`.
- i18n: `src/i18n/locales/en/calendar.ftl` (9 ids) + `node scripts/i18n-gen.mjs`. The
  literals ratchet caught the first draft's `label: "(task)"` — the right answer was to
  drop the field (the query text is what a filter chip will show), not to translate it.
- **Bug the tests caught:** `parseIsoDateLike` already returns a ZERO-based month, so
  `parts.m - 1` filed every record a month early. `journalTitleForDate` passes it through.
- Tests: 8 (`dates.test.ts`) + 9 (`collector.test.ts`) + 6 render (`MonthView.test.tsx`).

**Phase 3.6 + 3.11 landed — the WEEK face and the all-day/deadline model.** The collector
now carries the *shape* of a record, not just its day: `time`/`endTime` (so a timed item is
placed on its hour line), `allDay`, and `deadline`. Its date order is the plan's §6.3 —
`scheduled` → `deadline` → `at` → `start` → `date` (was `at` first) — read from BOTH
spellings (`SCHEDULED: <…>` facets and `scheduled::` properties). A **deadline is its own
fact**: `deadlineFlags(events, day)` is read from the deadline field alone, so a task
scheduled Monday and due Friday draws its bar Monday and its ⚑ flag Friday (§6.9). New
pure helpers: `timedLanes` (minutes-from-midnight placement, **per-cluster** lane counts so
an isolated item keeps full width while overlapping ones share), `bandEvents` (all-day items
on every day they touch, spans on every day they cover, and NEITHER on an hour line), and
`dayTimeOfIso` — which reads a time from `YYYY-MM-DD HH:MM[:SS]` **and** OG's
`<YYYY-MM-DD Mon HH:MM>`, because a parser that stopped at the date would silently turn
every timed item into an all-day one. `WeekView.tsx` (new): day heads, the all-day band,
and a 24-hour column per day with absolutely placed bars; an item with no recorded end gets
a display-default length and says so (`calendar-item-open`, dashed). The panel gained a
**Month | Week** switch over one shared anchor day (a month step moves the anchor to the
new month's first day; a week step moves it by 7), and the ⚑ flag is drawn in the month
cell too. The ⚑ glyph is CSS `content`, never markup, so it can never become translatable
text; its accessible name is `calendar-deadline-flag`. i18n: 8 new en+zh-CN ids with
hashes accepted, and the period-stepping keys renamed (`-month` → `-period`, honest for a
week view). Tests: +6 collector, +7 dates, +7 week render, +1 month flag.

**Phase 3.7–3.9/3.8b landed — the calendar became a live editing surface.** The exit
criterion's second half is now met: drag/resize rewrite ONLY the time property, as one
undoable edit, through the guarded save path.

- **`drag.ts`** (pure half): `planMove` / `planResize` turn a destination slot into the
  write — a move keeps the item's length (or its display default when no end is recorded),
  a multi-day span shifts BOTH ends by the same day delta, and a drag between the band and
  the hour grid adds or drops the time (`writeField` writes a time into the SAME field:
  `at:: 2026-12-14 09:30`, `date:: 2027-03-02 09:30` — never a second property). A planning
  facet goes back inside its `<…>` with its repeater intact (`readSchedule` → `setSchedule`),
  so a repeating task dragged to a new day is still the same repeating task. The write is
  wrapped in `withUndoUnit("calendar-gesture", [page])` and starts with `blockWritable`, so
  a read-only note refuses and nothing is touched (tested).
- **Geometry is pure too**: `weekSlotAt` (gutter + seven equal columns, scroll-aware) and
  `monthSlotAt` (a head row above six week rows) live beside the grid maths, so the views
  own pixels and the drop's time cannot disagree with a bar's height.
- **`gesture.ts`** owns the pointer protocol: pointer capture, a 4px threshold so a CLICK
  stays a click (it opens the block; a drag writes — never both), `Esc` cancels, and a
  **grab offset** (a bar grabbed at 09:45 of a 09:30–10:00 bar moves by the point held, not
  by snapping its start under the pointer — the first draft got this wrong and the test
  caught it). The ghost renders the PLAN itself, so what the pointer shows is what a release
  writes; overlaps tint the ghost and show a conflict count but never block a drop (§6.4).
- **3.9 config** (`config.ts`): `tine.calendar.*` properties on a page marked
  `tine.calendar:: true` (located through the query engine, like the exports page) give
  sources, default view, horizon, snap grid, minimum duration, weekends and the deadline
  tint. Every malformed value leaves the default standing (bounds checked, never clamped
  into something the user did not ask for). Source labels are `UiText`: a catalog message
  for the built-in Task source, **raw graph text** for a tag/property the user declared —
  a tag name is vocabulary, never translated. Panel chips hide a source for the session (no
  preference is written into the notes), and the gear shows the effective settings and WHERE
  they came from. **Remaining honestly**: editing the settings from the panel is a
  follow-up — today the graph is the editor, which is what decision D1 asked for.
- **3.11 tinting**: `deadlineUrgency` counts whole days in the LOCAL calendar (UTC of the
  y/m/d parts, so a DST day neither adds nor loses one) and tints the ⚑ overdue → due →
  urgent → far, in both views.
- **3.7 quick create** (`create.ts` + `QuickCreate.tsx`): task / event / expense / workout /
  body metric, written through `appendToJournalDay` — the app's single capture writer, which
  admits the day, refuses a file held elsewhere, and flushes (never a bare file append). The
  form is inside the panel, not floating at the pointer, so a keyboard can always reach it.
  It invents no property beyond the kind's tag and the `at::` that dates it: an amount or a
  metric value is the user's to record.
- **Not built, and said so**: "from template" (§12), drag-to-create across an empty interval
  (§6.4 — click-to-create is in), and §6.10's keyboard parity / touch gestures, which belong
  to the plan's accessibility pass. 3.3's "runs in a worker" is still the main thread: the
  shipped path goes through the backend per source, which is where the cost already is.
- **Tests**: +13 drag (incl. the writer against a real store: one undo step, repeater kept,
  read-only refusal), +6 config, +4 create, +5 week render (drag plans a move, a click stays
  a click, resize + Escape cancels, tints, empty-slot slot), +3 month render (drag across
  days, span edge, quick-create), +2 geometry. Calendar now 55 pure + 22 render.

**Five house guards caught the new surfaces, and each one taught a primitive.** The first
full-suite run after this work showed 6 NEW failures beyond the pre-existing 26 — all mine,
all guard tests:
`dialogActions.guard` (`calendar-create-actions` was a hand-rolled confirm row → now
`<DialogActions>`), `focusOnMount.guard` (`autofocus` → `ref={(input) => focusOnMount(input)}`),
`pageProperties.guard` (my config reader parsed the settings page's `pre_block` with
`facetsOf` → now `pageHeaderProperties(page)`), `windowRealm.guard` (`window.addEventListener`
+ `instanceof HTMLElement` → `onEachWindow(...)` + `isHTMLElementNode(...)`, so a gesture
works in every Tine window), and `tinePropertyKeys.ratchet` (one pass-through write site in
`src/calendar/drag.ts` → registered in `PASS_THROUGH` with the reason that it writes back the
date field the note already used, never a key of its own). The `dialogActions` guard also
requires the sibling import `"./DialogActions"`, so the quick-create form moved from
`src/calendar/QuickCreate.tsx` to `src/components/CalendarQuickCreate.tsx` — where the app's
dialogs live — leaving its logic in `src/calendar/create.ts`. All 6 are green again, and the
main suite is back to exactly the pre-existing 26 failures.

**Not yet done in Phase 3:** the §6.10 keyboard/touch parity, drag-to-create, and the
worker move. **Also still open from Phase 2:** 2.8 (`sum_where`/`count_where`/
`slab_cost` — deferred deliberately: it is on the Phase-6 budget path, not the calendar
path) and all of Phase 2b (units), whose only Phase-3 dependency is `#Workout`/`#Tariff`
display, not the calendar itself.

**Fixed a real regression in the sheet memo (not introduced here, but in the seam I
extended).** `SheetFormulaMemo.test.tsx` was failing — one row edit re-evaluated EVERY row's
cells (42 evaluate calls, expected ≤3). The cause was the earlier session's uncommitted
lookup wiring reading `opts.rows()` **inside** each per-cell memo (the results memo AND the
filter memo), so every cell subscribed to the whole row-set accessor: the exact cost
`createFormulaResultsMemo` exists to avoid, and a violation of ADR 0084's memo contract. The
read is now `untrack`ed — the `mapArray` above already owns the row-set dependency, so
membership changes still rebuild the list while a one-row edit touches one row. Verified
against a clean HEAD worktree (the file passed there) and green now.

**Pre-existing failures to carry forward (NOT this session's work; all pass at a clean HEAD
worktree).** Main config: `keybindings` (19), `nativeChrome` (4), `appIcons.guard` (1) —
these fail at HEAD itself; `editorDriver.guard` (1) is the earlier session's
`BlockProperties.test.tsx` direct-textarea access; `pdfjsAssets` (1) needs the `npm test`
preamble's decoder build. Render config: `Block.marginComment` (2), `ownPropertiesUI` (1),
`reattachProperties` (8) are the block property editor's append/reattach; `QueryRun8` R8-1
(1) — the table's typed-date chip no longer opens the picker, because the new date-chip
markup (ADR 0089) hangs only `onDblClick` on its `PageRef` path; `coldBlock` (1) — Block's
cold-capture parse ordering (Block.tsx was split by the earlier session). I fixed one of
these (`document/surface`, the missing `# why:` annotation) and the two I had introduced
(`zh-CN` catalog coverage, the `topbar.atRest` census budget).

**2.7 done — exact-decimal money.** New `src/sheet/formula/decimal.ts` (`decimalSum`,
`decimalAdd`, `decimalExact`): each operand is read from its **shortest round-trip
spelling** (`String(0.1)` is "0.1", not the binary expansion), aligned as scaled BigInt
units, added, and rebuilt from its digits — so `0.1 + 0.2` is `0.3` and a ledger of cents
sums to what the entries name (§9.7). Wired into **`+` between two numbers** (`eval.ts`)
and into the **rollup sum/avg** (`reduceChildValues`). Honest limits: a value with no
plain decimal spelling (`1e21`, `Infinity`, `NaN`) has no exact form and the sum falls back
to float addition, reported by `decimalExact`; `*` and `/` stay floating-point with
`round(x, n)` as the explicit rounding primitive. Tests: 6 in `decimal.test.ts`.

**2.9 done — `lookup(…, dateKey, direction)`.** `"before"`/`"after"` pick the NEAREST
record strictly on that side of **this block's own `dateKey` value**, which is what makes
`lookup("MeterReading", "meter", X, "reading", "at", "before")` the *previous* reading
(§5.32) and means the asking record cannot match itself. An own non-date, a missing date
key, an unknown direction or a 7th argument are visible errors; the ends of a series are
`null`, never a wrapped-around value. (A pre-existing test caught a real bug on the way:
"latest" must stay the default, so only `"after"` prefers the earliest.) Tests: +6 in
`lookup.test.ts` (13 total).

**2.3 aligned with §9.4** (was: error on a non-numeric child): a `null` or non-numeric
child now **skips and is counted**, `avg` divides by **contributors**, and there is never
a silent zero — matching the engine's own aggregate semantics (`statistics.rs`,
`queryAggregate.ts`). The skip count rides the number as `disclosure` (`value.ts`) and the
cell shows it beside the value with the query footer's own string
(`query-skipped-non-numeric`), never inside the number's text (`CellView.plain.note`,
`SheetFieldValue`); styled `.sheet-skip` in `src/styles/sheetLinks.css`, mirroring
`.qs-skip`. A child whose own expression failed still **propagates** rather than being
counted as a skip (errors are values, ADR 0028). Tests: 7 pure + 2 evaluator + 2 cell.
Not yet in the editor's insert palette: the four new functions evaluate anywhere, but the
formula editor's button groups only list members, so they must be typed (follow-up).

**Known limits to carry forward.** The vocabulary is per *view*, not per field
(ADR 0086); the vocabulary page must be loaded for paths and ⚠ to appear (auto-load is
future work); `documentPathOf` (the document-tree ancestor path) is now **unused** by
the ref cell and should be deleted or repurposed before the picker lands.

---

## Tags: what a tag is, its colour, and its schema (ADR 0087)

Delivered this phase, frontend-only, no new write path:

- **`src/tagIndex.ts`** — the tag universe. A tag is a page *used as a tag*: the
  declared half comes from the ONE query engine (`(all-page-tags)`, OG
  `rules.cljc:96-98`, `Attr::UsedAsTag` — the pages some page names in `tags::`),
  the seen half from the inline `#tags` + `tags::` values of the loaded feed pages
  and of the page being edited. `pageTagNames` / `blockTagNames` / `tagNames` /
  `refreshTagIndex`. The query runs once per editor open; the loaded-page scan is a
  memo keyed on the feed pages' change keys (never `dataRev`: `dataRevision.ratchet`
  forbids production readers, and `changeKeys` is the sanctioned seam).
- **`src/tagColors.ts`** — `tagColor(name)` reads the tag *page*'s `color::`
  (built-in swatch name or any CSS colour, the same vocabulary `blockColors.ts`
  uses), and `tagColorStyle` puts it on `--tine-tag-color`. Applied by
  `PageRef` for `#tags` (render/inline.tsx), the sheet chip, and the tags editor, so
  a tag cannot show two colours; no page or no `color::` ⇒ the theme's tag colour.
- **Tags in the property panel**: `BlockProperties` leads with a tags row of the
  same chips (click or `+` opens the tags editor, which is the existing transient
  layer). The raw `tags::` text row is gone — the chips are the tags.
- **`tinePropertyKeys.ratchet`**: `tags` registered as an **OG-owned** key (OG
  `graph-parser property.cljs`); `BlockProperties.tsx` (2) and `PropertyEditor.tsx`
  (2) added to `PASS_THROUGH` with their reasons.

**Known limit (stated, not hidden).** A tag first used on a page this session never
loaded is not *suggested* until that page loads or some page declares it in `tags::`;
typing it always works, and `(all-page-tags)` covers the declared tags graph-wide.
Making the suggestion set fully graph-wide needs a backend tag index — one cached
pass over the block facets (the `tag_targets` walk in `crates/tine-store/src/query/
index.rs` is the shape; it currently reads page-level `tags::` only) plus a command
registered in `src-tauri/src/command_surface.rs`, the frontend interface/mock/published
implementations, and `src/lateLanding.guard.test.ts`.

**Not in this phase, deliberately.** The per-block right-aligned tag strip (it
changes every block's rendered text, which pinned presentation tests assert) and
`@tag` mentions (new inline syntax) are decided in ADR 0087's consequences and need
their own contract/test updates.

**Resolved after that note (2026-12-15).** The two red guards were diagnosed and
fixed, and the split landed:

- The real defect behind `Block.pagePropertyEnter.test.tsx` and the cross-block
  caret-navigation family was **not** the split: the block-properties panel now opens
  by itself while a block is edited, so `manageProperties` was true and the Editor's
  `hideFn` answered `HIDE_ALL` — which hid the *page's own* `alias::`/`title::`
  preamble from the buffer. Fixed in the Editor, where the predicate already lives:
  `props.manageProperties && !isFirstPagePropertiesBlock(node().raw) ? HIDE_ALL`.
- Block.tsx was split on purpose: `BlockPropertiesChrome.tsx` (trigger + panel + the
  open/pin rules), `blockAcItem.ts` (one autocomplete candidate), `sheetCellCommands.ts`
  (commands a sheet cell must never run), `blockEditorText.ts` (the buffer-text
  question, null-safe). **Block.tsx: 3466 → 3406 lines**, so the size ratchet passes.
- Still open, unrelated and pre-existing: `Block.marginComment.test.tsx` has two
  **md-only** failures (the org twins pass) in the `tine.quote::` hide path.

**Tags, cont. (ADR 0087).** Clicking a tag chip in a table now opens that page
(`SheetFieldValue`: only the `tags` / `prop:tags` chips are links; an enum chip keeps
its value menu), and a page that declares a schema (`tine.fields::`) shows its tagged
blocks as a table with no setup — `src/tagPageTable.ts`, with `tine.tag-table:: true`
/ `false` still deciding explicitly. The LifeOS demo fixture moved to
`src/lifeosDemo.ts` (`mock.ts` is at its size baseline and now *shrinks*): a vocabulary,
a typed `ref` table, and the same primitives for lifts, sleep and expenses, each with
a tag page that opens as its own database.

---

## The record's day: a timestamp with seconds, and the journal home (ADR 0088)

Delivered, frontend-only, no new `tine.*` key:

- **`src/sheet/typed.ts`** — the ONE ISO recognizer accepts optional seconds
  (`YYYY-MM-DD HH:MM[:SS]`); `IsoDateParts.time` keeps `HH:MM` plus `:SS` when the value
  had it, so readers that want whole minutes are unchanged (`dateToUtcDate` reads
  `slice(0, 5)`). The formula path, the sheet cells and the picker all read through it.
- **`src/components/DatePicker.tsx`** — a `datetime` **property** now shows the clock-time
  row (`schedule target || fieldType === "datetime"`), with `HH:mm:ss` (placeholder,
  `maxlength` 8, validation), seeded from the stored value and seeded by "Add time" from
  the clock *with seconds*; the commit uses the **edited** time signal, so an untouched
  time still round-trips byte for byte. The repeat row stays schedule-only.
- **`src/recordHome.ts`** — `recordTimestampKey` (`at`, only when a class types it as a
  date), `timestampDayTitle` (pure), and `rehomeRecordToTimestampDay`: the one block moves
  into the journal for its timestamp's day, through `admitPageFile` (the read precedes the
  write; a missing day is synthesized from `emptyPage`; a page holding the name with
  unsaved work refuses) and `moveBlock` (one conflict-checked, undoable transaction), with
  a toast. Scoped to records **already homed in a journal** — a domain-page record is
  never re-homed — and hooked onto the one guarded field write (`writeField`'s `prop:`
  branch), so the panel, the sheet cell and the picker agree by construction.
- **`src/components/SheetFieldValue.tsx`** — the `page` column (already present in
  query/tag tables) is now a **link to the row's home**: the tag page stays a view that
  links to where the record lives, and the record's tag chip links back (ADR 0087). Cursor
  styling lives in the new `src/styles/sheetLinks.css` (app.css is at its baseline and may
  not grow), imported from `main.tsx`.
- **Messages** (en + zh-CN, `i18n-gen` re-run and `i18n-accept zh-CN` recorded):
  `date-date-picker-hh-mm-ss`, `records-moved-to-the-day`.
- **Fixtures**: a DTO **seeds** the facet cache, so a test fixture that ships a raw without
  its parsed `tags`/`properties` reads as a block with no properties at all — worth knowing
  before writing another document-level test (found the hard way here).
- **Demo** (`src/mockLifeosDemo.ts`): the `Expense` class declares `at=datetime` and the
  train ticket carries `at:: 2026-12-14 07:40`.

### Typed property rows, and a date that is a link (same session, ADR 0087/0088)

- **`src/sheet/config.ts`**: one `fieldTypeLabel(type)` for the field menu and the property
  panel (SheetTable's private `schemaTypeMessage` is gone — one source for the type
  vocabulary), plus `sheet-type-enum` in en + zh-CN (`i18n-gen` / `i18n-accept` re-run).
- **The property panel shows types and uses them.** Each row prints its class-declared type
  beside the key, and the row's control follows from it: a `date`/`datetime` value is a
  `date-chip` that **links to that day's journal** (clicking it goes there — the tag chip's
  twin, ADR 0087) with a pencil that opens the picker (calendar + clock + seconds); a
  `checkbox` is a checkbox, not the word "true" in a text box; everything else stays the
  text input. The "From tags" offers now carry their type too.
- **A sheet cell splits the same way**: the chip links to the day (`SheetFieldValue`, via
  `journalTitleForDate`), and a pencil beside it (`.sheet-cell-edit-time`) opens the typed
  editor, so a date is both followable and editable without guessing. Planning chips
  (`SCHEDULED:`/`DEADLINE:`) keep their picker on the single click — those are OG's tokens,
  not the record's field — and `SheetTable.test`'s typed-cell test now clicks the pencil.
- **`src/journal.ts`** hosts `journalTitleForDate(value)` (pure; reads the ONE ISO
  recognizer), so the panel, the cell and the re-home rule share one answer;
  `recordHome.timestampDayTitle` delegates to it.
- Deliberately NOT done: double-click-to-edit on a link. A browser fires `click` before
  `dblclick`, so a navigating chip cannot also be the edit target — the pencil is the
  separate, discoverable editor on both surfaces.
- **"I can't see linked references" is exactly what a missing index entry looks like.**
  With zero rows the whole section is not rendered (`LinkedReferences.tsx`'s
  `mergedGroups().length > 0` gate) — no heading, no `0`. Behind it, a backlink is decided
  by the reference *index*, not the render: `query.rs::block_has_reference` →
  `tine_core::reference_evidence`, with the block-signature bloom built from the block's
  **raw text** (`BlockSignature::of_text`). `at:: 2026-12-14 07:40` holds neither the name
  `Dec 14th, 2026` nor a ref shape, so no UI (badge, chip, link colour) can produce the
  row. A block that *lives* on a page is also excluded from that page's own references
  (`query.rs`'s `ReferenceSourceExclusions(self_page)`), so ADR 0088's move makes a day's
  record content-only — the two mechanisms cannot both fire for one block.
- **ADR 0089 landed in the backend too** (`crates/tine-store`, the native store — no
  wasm rebuild needed: `lsdoc-wasm` does not depend on `tine-store`, and `npm run
  check:lsdoc-oracle` passes). New `src/date_value_refs.rs`: `whole_iso_day` (the
  `parseIsoDateLike` shape, ASCII byte view), `journal_format(config)` +
  `JournalFormat::spellings(day)` (every name a day is written as),
  `date_reference_names(block, format)` for the index, `names_day`/`first_match` for
  the walk. Wired at three seams in `query.rs`: `explicit_reference_names_where`
  (so the candidate index — and the publication that follows it — admits the page
  holding the record), `block_has_reference`/`block_reference_evidence` (an extra
  `Option<&DateNeedles>` that is `None` on every Plain/unlinked path, because a date
  value is an *explicit* reference), and `page_affects_backlinks` (so editing a date
  value invalidates its day's backlinks). The row's occurrence carries the property
  value's own byte span (mapped to UTF-16) and the property-derived rule name, so the
  highlight lands on the text that named the day. Tests:
  `crates/tine-store/tests/date_value_refs.rs` (3 cases: a domain-page record is
  listed by its day; a bare date equals a datetime while text holding a date is not a
  date value; a record on its own day stays content). The store aggregated
  integration target needs `#[path] mod date_value_refs;` in `tests/integration.rs`.
- **The repo's own guard caught my first draft**: `og_k1_guards`'s
  `fixed_byte_prefixes_are_checked_throughout_core_and_store` (I-4/I-22) rejects
  fixed-prefix slicing of a `str` (`text[..10]`, `time[..2]`) — a byte length does not
  prove a UTF-8 boundary. Fixed by reading the byte view and probing the one string
  part with `str::get(..10)`; byte-buffer indexing is explicitly allowed. Worth
  remembering for any new string-shape parser here.



## Phase 4b (planned): engine time as a first-class fact — ADR 0090

Verified before writing anything (do not re-litigate these):

- **Tine authors no block creation time.** `created-at`/`created_at` appears in
  `crates/tine-store` only in query code (`query/eval.rs:1107` reads the property;
  `query/memo.rs`, `query.rs` mention it) and in
  `crates/tine-core/src/reference_evidence/og_built_in.rs` (the hidden-props list).
  **No write path.** So `(between created-at …)` answers only for OG-authored files;
  a Tine-created block has no instant.
- **The page level already has a time.** `page_modified` returns
  `[graph-relative path, Unix seconds]` (`src/types.ts:198`), from the file mtime
  (`observed_mtimes`, `crates/tine-store/src/model.rs:1450`). Per **page**, not per
  block.
- **The checkpoint is a disposable cache, not storage.** It lives in app-data
  (`src-tauri/src/graph.rs:241`, `launch-checkpoints/<stem>.bin`); its header says a
  checkpoint "damaged, of other format, parser, root or config … is never refused,
  repaired or migrated"; a cold launch rebuilds from the markdown files (ADR 0070).
  A fact kept only in the projection dies on a clone.
- **The graph is a git repo Tine autocommits** (`src-tauri/src/git_settings.rs`,
  ADR 0078). Durable facts must be files inside the graph, written through the guarded
  path (temp + fsync + rename, base-revision check; ADR 0007).

Decision (ADR 0090): engine time persists in a **per-page companion file inside the
graph**, never in the markdown, never only in the checkpoint. `ProjectionExtra` gains
`created_at_ms`/`modified_at_ms` as a cache populated from the companion at cold launch.

Staged implementation order (each step independently verifiable; nothing touches the
guarded save path until the format and the read side are pinned):

1. **Format + pure logic first.** Define the companion payload (block-UUID → the two
   instants) and the pure serialization, with tests. No I/O, no write path — the format
   commitment the ADR needs before any file is written.
2. **`ProjectionExtra` fields.** Add `created_at_ms`/`modified_at_ms` (additive; nothing
   populates them yet) so the DTO can carry them.
3. **Cold-launch read.** The store builder reads the companion beside each page and
   fills the projection.
4. **Write side (the careful one).** Set `created_at_ms` at block creation and bump
   `modified_at_ms` on edit, through the same guarded save as the page. This is the step
   that must not add a second, unguarded file-write path (AGENTS.md).
5. **Query source swap.** `eval_timestamp` reads the projection field instead of
   scanning properties.
6. **Frontend badges.** The properties panel shows read-only `Created`/`Modified` from
   the projection, hidden from the text buffer like `id` (ADR 0087).
7. **Migration.** An OG file's `created-at::` value moves to the companion on first save,
   so one block never has two answers.

Not started: steps 2+ are the next work; the write side (4) is the one to land alone.

**Step 1 done** — `crates/tine-store/src/engine_time.rs` (registered `mod engine_time;`):
the companion's format commitment alone (pure `parse`/`render` over `tine_core::edn`, no
I/O). `BlockInstant{created_at_ms,modified_at_ms}`; `Companion = BTreeMap<id,
BlockInstant>`; EDN shape `{:tine-engine-time 1 :blocks {#uuid "…" {:created-at …
:modified-at …}}}`. **Byte-stable** (a `BTreeMap`, so a no-op save renders identical
bytes — no autocommit churn) and **lenient** (missing/malformed/other-version ⇒ the
blocks it can read, never a partial or invented one; absence is a fact the UI shows as
"—"). 6 tests, all green (`cargo test -p tine-store --lib engine_time`): round trip;
byte-stable + id-ordered (ids inserted out of order still render ascending);
empty reads empty; another version reads empty; a block missing an instant contributes
nothing; unknown keys and a non-map block are ignored. `cargo fmt -p tine-store` clean;
no warning from the new file. Format chosen = **EDN**, the graph's existing `.tine`
metadata format (`tine_core::edn`), not a new mini-format.



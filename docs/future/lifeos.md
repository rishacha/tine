# LifeOS — a generic, block-level model for life management in Tine

> **Parked plan (personal fork).** Moved here from the untracked `.plans/` scratch so
> it travels with the repo and survives a machine change. What has shipped and what is
> left is in [lifeos-status.md](lifeos-status.md); how to pick the work up on another
> machine is in [README.md](README.md). The decisions below are recorded as ADRs
> [0082](../adr/0082-vocabulary-references.md)–[0090](../adr/0090-engine-time-persists-outside-the-markdown.md).

Status: **partly implemented — design still leads the work.** Local working plan for the personal
fork, alongside `data-model.md` (typed block collections) and the agent plans in
`.plans/agent/`. This document supersedes and elaborates `data-model.md`: it is
the same model, taken to its conclusion across finance (ledger, portfolio, budgets,
goals, mutual funds, FDs, SIPs), utilities (electricity, gas, water) with tariffs
and taxes, health and labs, workouts, inventory, calendar, geo, travel, units and
conversions, charting, AI receipt ingestion — and beyond, to any domain the user
invents.

The goal is **one generic mechanism**, not a suite of apps:

> Every block is a record. Every tag is a table. Every property is a column.
> Every reference is a dropdown. Every formula is a computed column. Every
> template is a copyable structure. Every chart is a view.

Nothing domain-specific is hardcoded. The code provides **primitives** (tags,
properties, schemas, formulas, references, views, templates). The user composes
**domains** out of them. This is verified throughout: everything below is plain
Logseq markdown, and the same primitives model expenses *and* wine cellars
*and* pet care *and* job applications with zero new code.

---

## Table of contents

1. [Philosophy and competitive landscape](#1-philosophy-and-competitive-landscape)
2. [The single model](#2-the-single-model)
3. [The view layer (table · board · grid · chart · calendar)](#3-the-view-layer)
4. [The workout model, in full (3 levels + set subtypes)](#4-the-workout-model-in-full)
5. [Domain schemas (a catalogue)](#5-domain-schemas-a-catalogue)
6. [The calendar pane](#6-the-calendar-pane)
7. [Geo-locations and travel](#7-geo-locations-and-travel)
8. [Financial portfolio and dashboards](#8-financial-portfolio-and-dashboards)
9. [Formula engine, units & conversions](#9-formula-engine-units-and-conversions)
10. [Recurring entities — the Series model](#10-recurring-entities--the-series-model)
11. [The vocabulary system](#11-the-vocabulary-system)
12. [The template system](#12-the-template-system)
13. [The chart view](#13-the-chart-view)
14. [What is hardcoded vs. what you define](#14-what-is-hardcoded-vs-what-you-define)
15. [Implementation plan](#15-implementation-plan)
16. [Open design decisions](#16-open-design-decisions)
17. [File manifest and ratchet headroom](#17-file-manifest-and-ratchet-headroom)
18. [Tests and verification](#18-tests-and-verification)
19. [Risks and non-goals](#19-risks-and-non-goals)

---

## 1. Philosophy and competitive landscape

### 1.1 The camps

Every tool that tries to help a person manage their life falls into one of a few
camps. Each is strong somewhere and blind somewhere else.

| Camp | Examples | Strengths | Blind spots |
|---|---|---|---|
| **Plain-text accounting** | Ledger, hledger, Beancount, Fava, Paisa | Financial rigor; double-entry; multi-commodity; separate price database; balance assertions; scriptable | CLI-only; a *separate* ledger file, disconnected from notes; no calendar/geo/workouts; no block records |
| **Database note-tools** | Notion, Anytype | Relations + rollups; dashboards; calendar views; templates; typed properties | Page-level records (a page is the row); cloud or encrypted-blob storage, not plain files; one Type per object |
| **Outliner structured-data** | Tana, Logseq DB (beta) | Outline-native nodes; supertags/live queries; everything is a node | Tana: cloud-only, no formulas/lookups/rollups. Logseq DB: a *storage* migration (markdown→database) adding property history and bi-directional properties, **not** typed schemas, formulas, or classes |
| **Object note-tools** | Capacities | "Everything is an object"; daily-note-first; emergent types; smooth UX | Page-level objects; cloud-only; no block records; no formulas |
| **Markdown + plugins** | Obsidian + Dataview/Templater/Calendar/Tracker | Plain files; huge ecosystem; SQL-ish queries; charts | 4–6 plugins to break; page-level frontmatter only; read-only tables; nothing at block level |
| **Spreadsheets** | Excel, Google Sheets | Familiar formulas; pivot tables; charts; universal | No link to notes/tasks/calendar; manual everything; not plain text |

### 1.2 The gap nobody fills

Nobody offers, in one tool:

1. **Block-level** typed records (many records inside one journal entry), *and*
2. **Multi-class** tagging (a block that is both `#Expense` and `#Business`), *and*
3. **Formulas + cross-table lookups + child rollups** (Tana and Logseq lack all three), *and*
4. A **unified calendar** across every record type, *and*
5. **Plain-text files** you own, offline-first, open source, *and*
6. **Financial-grade** features (price DB, exchange rates, accounts, amortization), *and*
7. **Charts** of anything, *and*
8. **Templates** that deep-copy real block trees.

Tine already provides most of the *primitives*: block properties, `tine.fields::`
schemas (ADR 0026), tag write-back (ADR 0027), the formula DSL (ADR 0028), query
unification (ADR 0030), guarded writes (ADR 0012). LifeOS is the **union**: the
supertag UX of Tana, the relational dashboards of Notion, the financial rigor of
plain-text accounting, the file ownership of Obsidian — built on Tine's Sheets.

### 1.3 Design principles

1. **One generic mechanism.** No domain is special-cased in code.
2. **The file is the source of truth.** Everything round-trips to plain Logseq
   markdown; Logseq opens the same graph; a `git clean` never eats user data.
3. **Emergent schema.** Tag blocks first; declare the schema when it earns its
   keep. `tine.fields::` is optional and additive.
4. **Multi-class, not single-type.** A block can carry many class tags and
   appears in every corresponding table, with one source block behind them all.
5. **Derived, never stored.** Formulas, lookups, rollups, chart series and virtual
   recurring occurrences are computed at render time. They never dirty the block.
6. **Guarded writes only.** Every mutation uses the base-revision-checked atomic
   save path (ADR 0012). Financial and health data are never at risk.
7. **Honest degradation.** A broken schema, a missing reference, a cyclic formula,
   an unsupported chart — each shows a visible, non-destructive message. Never a
   guessed value; never data loss.

---

## 2. The single model

### 2.1 Primitives

| Primitive | What it is | Example |
|---|---|---|
| **Record** | A block with one or more class tags and properties | `- Lunch #Expense`<br>`  amount:: 42.50` |
| **Class** | A tag page with an optional `tine.fields::` schema | `Expense` page declares `tine.fields:: amount=number;…` |
| **Property** | A `key:: value` line on a block | `amount:: 42.50` |
| **Field** | A named slot in a class schema, mapping to a property or built-in facet | `amount=number` |
| **Vocabulary** | A tree of blocks on a page, each with a stable `id::`, forming hierarchical choices | `Categories`: `- Food` / `  - Groceries` / `    id:: 6650b2…` |
| **Reference** | A `((block-id))` value resolving to a vocabulary node's display path | `category:: ((groceries-id))` → "Food › Groceries" |
| **Derived field** | A read-only computed column (formula / lookup / rollup) | `tine.formula.usd:: amount * rate(currency,"USD",at)` |
| **Series** | A block with `SCHEDULED:` + repeater; produces virtual occurrences | `SCHEDULED: <2026-12-01 Wed +1m>` |
| **Lookup** | Cross-table reference by property match | `lookup(#Price, ticker, ticker, "price", at)` |
| **Rollup** | Aggregate over child blocks | `sum(children, reps * weight)` |
| **Posting** | Creating a concrete block from a virtual occurrence | "Post this occurrence" → real journal block |
| **View** | A rendering of a query result: table, board, grid, chart, calendar | `tine.view:: chart` |

### 2.2 How a block becomes a database row

```
Journals/2026_12_14.md:

- Lunch at L'Entrecôte  #Expense  #Business
  amount:: 42.50
  currency:: EUR
  category:: ((groceries-block-id))
  at:: 2026-12-14 13:15
  merchant:: L'Entrecôte
  tx_id:: ch_3JkL9x...
  receipt:: ![receipt](../assets/receipt-20261214.jpg)
  tax_deductible:: true
```

1. The block carries `#Expense` → it is a row in the `#Expense` table.
2. It also carries `#Business` → it also appears in the `#Business` table.
3. The `Expense` tag page declares its schema; opening it shows a typed, sortable,
   filterable, groupable table.
4. `category:: ((groceries-block-id))` resolves to "Food › Groceries" in the UI.
5. The block **stays** in `journals/2026_12_14.md`. The table is a *view*.

### 2.3 Multi-class tags

A block may carry any number of class tags and appears in every corresponding
table. Editing a property in any table writes the one source block; all views
stay consistent because there is **one block, one source of truth**. This is more
flexible than Anytype's one-Type-per-object or Notion's one-database-per-table.

### 2.4 The journal is the time block

Every block has one **home day**: the journal page it physically lives on. The
day is the single home for every timed block — an expense, a workout, a bill, a
task, an event — and a domain page (inventory, loan, trip) is purely a *view*
that collects it. (This supersedes the earlier "inventory/loan blocks may live
on a domain page"; see ADR 0091.)

A block relates to a day in one of three **presence modes** (ADR 0091):

- **Home** — the block's own day (one page). A fact-time (`at`/`start`/`date`)
  or the created day decides which.
- **Projection** — it *appears* on another day (a reference, a ⚑ deadline, a
  calendar bar) without a second block.
- **Instance** — a *new* block records a new fact (a posted occurrence, a
  completion log), linked back — never a copy.

So a task's **due date is a projection**, not a second block: the task sits on
its created day and its due date *shows up* on the due day. Two blocks are
correct only when the second is a new *fact* (ADR 0085). This is what makes the
model file-native and Logseq-compatible.

The journal day page itself has **four faces** — the outline (markdown, the file,
the source of truth), a **Day view** (the same blocks on the clock, editable in
place), and **Week** / **Month** (the graph's whole calendar, anchored at the
page's own day). The one axis that splits the Day view is whether a block carries
a clock time: timed blocks sit on the hour grid, untimed ones in the **Notes**
band.

### 2.5 The open-world guarantee — nothing is ever dropped

The single most important rule. **A schema never restricts what a block may
contain; it only describes what is there.** You can never be stuck with a bill,
a lab report, or a record that has "one more thing" you cannot write down.

1. **Any block may carry any property.** There is no allow-list of keys.
   `tine.fields::` *orders and types* the columns you expected; it never forbids
   others. A property nobody planned (`street_light_tax:: 12.50`,
   `fixture_ref:: ((x))`, `note_3:: …`) is stored and shown like any other.
2. **Undeclared properties are always visible.** A table shows declared columns
   first (in schema order), then **observed strays in first-seen order, marked**
   (the ADR 0026 rule) — and an **Add property** control extends a record in place.
   Nothing is ever hidden because it was not anticipated.
3. **Unknown shapes degrade, never error.** A value the engine does not recognize
   (an odd unit, a broken ref, a new syntax) renders as text with a ⚠ where it
   matters; it is **never dropped and never blocks the record**.
4. **Round-trip is byte-exact.** The schema is a *view hint*, not a filter: if it
   is in the file, it is in the graph — and it is still in the file after a save.
   Removing a `tine.fields::` line changes rendering only; it deletes no data.
5. **Extending the model never needs code** — the extension ladder:

   | To add a… | You create a… | No code |
   |---|---|---|
   | new column | new property key on the block(s) | ✅ |
   | new table / type | new tag (a tag page) | ✅ |
   | new line on a record | new child block | ✅ |
   | new choice (category, kind, unit…) | new vocabulary node | ✅ |
   | new unit | new `#Unit` node (§9.13) | ✅ |
   | new conversion / rate | new dated record (§9.11) | ✅ |
   | new computed value | new `tine.formula.*` expression | ✅ |
   | new grouping / axis | new `tine.group-by::` value | ✅ |

The consequence: **the schemas in §5 are examples, not contracts.** Every one of
them is open, and any record may carry more than its schema names. The rest of this
document is a *catalogue of patterns*, not a set of closed forms.

### 2.6 Unbounded structure — the `#Charge` / `#LineItem` child-block pattern

Some things genuinely have an **unbounded** list: a bill's line items, an
invoice's charges, a receipt's rows, a statement's fees. A fixed set of columns
cannot hold "whatever the bill prints." The answer is the model's own shape: put
the unbounded parts in **child blocks**, so their number and kinds are open-ended.

```
- Electricity bill — Nov 2026  #UtilityBill  #Expense
  utility:: Electricity
  period_start:: 2026-11-01
  period_end:: 2026-11-30
  currency:: INR
  at:: 2026-12-05
  # ── anything the bill prints, as child lines ──
  - Energy charge  #Charge
    kind:: Energy
    qty:: 342
    unit:: kWh
    rate:: 7.14
    amount:: 2440.40
    taxable:: true
  - Meter rent  #Charge
    kind:: Fixed
    amount:: 40
    taxable:: true
  - Fuel surcharge  #Charge
    kind:: Surcharge
    amount:: 51.21
  - Street-light tax  #Charge        ← whatever the utility invented
    kind:: Levy
    amount:: 12.50
  - Late payment penalty  #Charge    ← a one-off, this month only
    kind:: Penalty
    amount:: 25
  - Loyalty rebate  #Charge
    kind:: Discount
    amount:: -30
  - GST @ 18%  #Charge
    kind:: Tax
    tax_name:: GST
    tax_pct:: 18
    amount:: 469.49
  - Rounding  #Charge
    kind:: Rounding
    amount:: 0.10
```

```
#Charge
tine.fields:: kind=ref;qty=number;unit=ref;rate=number;amount=number;
              taxable=checkbox;tax_name=text;tax_pct=number;notes=text
```

**Totals derive from the children**, so *whatever* charges exist are always
included — the record can never "miss" a line:

```
tine.formula.total::          sum(children, amount)
tine.formula.taxable_base::   sum(children, if(taxable, amount, 0))
tine.formula.net::            formula.total
```

- The scalar columns (`amount::`, `fixed::`, `tax::`, `fees::` in §5.34) are
  **conveniences for the common case**; the authoritative representation of an
  arbitrary bill is its **child `#Charge` list**. A bill with something nobody
  predicted is recorded by adding one `#Charge` child — no schema change, no code.
- `kind::` is a free `#Charge` vocabulary node (§11); add `Levy`, `Penalty`,
  `Rebate`, `Carbon tax`, `Meter rent`, `Transmission`, … whenever you meet one.
- The same `#Charge` pattern is the generic line-item mechanism for `#Expense`
  itemisation, `#Invoice`, `#Statement`, `#Receipt`, `#UtilityBill`, and any
  future document with rows.

### 2.7 A worked "surprise" — the test the model must pass

A new utility bill arrives with a **"green tariff" levy** and a **"paper bill
fee"** that no schema mentions:

```
- Electricity bill — Dec 2026  #UtilityBill  #Expense
  utility:: Electricity
  ...
  - Green tariff levy  #Charge
    kind:: Levy
    amount:: 88.00
    taxable:: true
  - Paper bill fee  #Charge
    kind:: Fixed
    amount:: 5.00
```

Result: the levy and fee appear as rows under the bill, the bill's `formula.total`
includes them, the utilities dashboard and the expense ledger see the new total,
the tax report counts the taxable levy — and **nothing was added to any schema or
any code**. This is the acceptance test for "absolutely generic": *meet a bill with
something new and record it in one line.*

### 2.8 One ledger — every money record is the same kind of thing

An expense, an invoice, a bill, a payment, a fund purchase, a deposit — they are
all blocks with an amount and a date. The model makes them **one ledger**, not five
apps:

- **A shared money shape.** Every money record carries `amount::`, `currency::`,
  `at::`, and optionally `account::` / `from_account::` / `to_account::`. Its tag
  (or a `class::`) says what it is: `#Expense`, `#Income`, `#Invoice`,
  `#UtilityBill`, `#Investment`, `#Transfer`, `#Refund`.
- **The ledger is a query, not a table.** A dashboard unions them:
  ```
  {{query (or (task #Expense) (task #Income) (task #UtilityBill) (task #Investment))}}
  tine.view:: table
  tine.fields:: at=date;class=text;amount=number;currency=ref;account=ref
  tine.sort-by:: at desc
  ```
- **Documents link to payments.** An `#Invoice` (or a bill) is a document with
  `#LineItem` / `#Charge` children (§2.6); the `#Expense` that pays it links back:
  ```
  - Acme invoice #1042  #Invoice
    vendor:: ((acme-id))
    issued:: 2026-11-20
    due:: 2026-12-05
    total:: 2440.40
    - Widgets (100)  #LineItem
      qty:: 100
      rate:: 24.40
      amount:: 2440

  - Paid Acme #1042  #Expense
    amount:: 2440.40
    at:: 2026-12-04
    invoice:: ((invoice-1042-id))
    from_account:: ((checking-id))
  ```
  `lookup(#Invoice, id, invoice, "total")` **reconciles** the payment against the
  document: a mismatch shows ⚠, never a silent swallow. The invoice holds the
  detail (line items, taxes, terms); the expense holds the cash movement; the
  reference ties them.
- **Investments are ledger entries too.** A `#FundPurchase`, `#FundSale`,
  `#FixedDeposit`, or any `#Holding` movement carries `amount::`/`at::` and links
  `from_account::`; so "how much did I invest this year?" and "what % of my
  portfolio is equity?" are queries over the *same ledger* as spending.
- **Everything is linked.** `invoice::`, `series::` (§10), `from_account::` /
  `to_account::`, `category::`, `goal::`, `envelope::`, `fund::` — a web of
  references that all resolve to display paths (§11). Adding a link never needs a
  schema change (you just add the property).

But a link is evidence, not ownership: a `category:: ((x))` proves a reference,
not that `x` is a category. The model never assumes more than the link says.

### 2.9 Journal → database → chart — the whole pipeline

Three steps, **one source of truth**, no export and no copy:

1. **Record** — type a tagged block in today's journal (or any page):
   `- Lunch #Expense` `amount:: 42.50` `category:: ((dining-id))`.
2. **View it as a database** — the tag page shows every `#Expense` as a
   **table** (sortable, filterable, groupable), a **board**, or a **grid**
   (§3). The journal entry *is* the row.
3. **Chart it** — the same query rendered as **line / bar / area / scatter / pie /
   donut** (§13): spending by month, spending **by category as a pie**, portfolio
   **by asset class as a pie**, and so on.

There is no separate "database app", no "chart app", no import step: **the journal
block, the database row, and the chart data point are the same record.** Record it
once and it is everywhere.

---

## 3. The view layer

A **view** is a rendering of one result set. Membership (which blocks are in the
set) is owned by the query or by the tag; **presentation** is owned by
`tine.view::` (ADR 0030). LifeOS adds two view types to the three that exist:

| `tine.view::` | Status | What it shows |
|---|---|---|
| *(unset)* … `list` | shipped | The default outline list of matched blocks |
| `table` | shipped (ADR 0026) | Editable field table; typed columns from `tine.fields::` |
| `board` | shipped (ADR 0027) | Kanban grouped by state/priority/tag/property |
| `grid` | shipped (ADR 0023) | TreeSheets-style 2-D grid of children |
| `chart` | **new (§13)** | uPlot line/bar/area/scatter of a numeric column |
| `calendar` | **new (§6)** | Month/week/day/timeline of anything with a date |

The same query renders as any of these; switching view is one property write.

```
{{query (and (task #Set #WeightSet) (property exercise "Barbell Squat"))}}

  tine.view:: table        tine.view:: board        tine.view:: chart
  ┌────────────────┐       ┌────────────────┐      ┌────────────────┐
  │ date   wt  rpe │       │ Dec 9 │ Dec 14 │      │110│          ●   │
  │ Dec09  105  9  │       │ 105kg │ 100kg  │      │   │      ●       │
  │ Dec11   95  7  │       │ 9 RPE │ 8 RPE  │      │100│  ●     ●     │
  │ Dec14  100  8  │       └────────────────┘      │ 90│●             │
  └────────────────┘                               └───┬──┬──┬──┬─────│
                                                     Dec9 11 14 16 18
```

### 3.1 The `tine.*` config family

All view config is one grammar family (`;`-separated `k=v`), parsed beside
`tine.col-widths` / `tine.col-aggregates` in `src/sheet/config.ts` (ADR 0026):

| Property | Applies to | Meaning |
|---|---|---|
| `tine.view::` | any | `table` \| `board` \| `grid` \| `chart` \| `calendar` |
| `tine.fields::` | table/board/chart/calendar | schema: `name=type;name=type` |
| `tine.formula.<name>::` | table/board/chart | a computed column expression |
| `tine.filter::` | table/board/chart | a boolean expression gating rows |
| `tine.group-by::` | board/chart | grouping axis (field, tag, or `formula.x`) |
| `tine.sort-by::` | table/chart | sort key + direction |
| `tine.tag-table::` | a tag page | show this tag's blocks as a table |
| `tine.chart.type::` | chart | `line` \| `bar` \| `area` \| `scatter` \| `pie` \| `donut` |
| `tine.chart.show::` | chart | `value` \| `percent` (share labels) |
| `tine.chart.x::` | chart | horizontal axis source |
| `tine.chart.y::` | chart | vertical axis source |
| `tine.chart.series::` | chart | column splitting into multiple lines |
| `tine.chart.aggregate::` | chart | `max` \| `min` \| `avg` \| `sum` \| `first` \| `last` |
| `tine.chart.annotations::` | chart | `max` \| `latest` \| `target:<value>` markers |
| `tine.calendar.sources::` | calendar | which tags/properties feed the calendar |
| `tine.calendar.horizon::` | calendar | how far recurrence expands forward |
| `tine.calendar.deadline_tint::` | calendar | urgency window for deadline colouring (e.g. `7d,2d`) |
| `tine.calendar.snap::` | calendar | drag grid in minutes (default `15`; day steps in month view) |
| `tine.calendar.min_minutes::` | calendar | shortest event a resize may produce (default `15`) |

### 3.2 Dashboards are just pages of views — convert anything, anytime

There is **no "dashboard block type."** `tine.view::` is an ordinary property you
add to **any** block, so anything can become a view of itself, and a dashboard is
simply **a page (or a block) whose children are view blocks**.

- **Any block → a view.** A block whose children are records becomes a `table`,
  `board`, `grid`, `chart`, or `calendar` by adding one `tine.view::` property. The
  data never moves; only the face changes.
- **Convert in place.** A table that is really a time series: set
  `tine.view:: chart` + `tine.chart.*`. A chart that should be a kanban:
  `tine.view:: board`. The switcher (List → Table → Board → Chart → Calendar) writes
  exactly that property — so "convert a sheet into a dashboard" is **one property
  write**, and it round-trips to plain markdown (OG shows it as a property line).

```
- Financial dashboard
  - ## This month
    {{query (and (task #Expense) (between at this-month-start this-month-end))}}
    tine.view:: chart
    tine.chart.type:: pie
    tine.chart.x:: category
    tine.chart.y:: amount
    tine.chart.aggregate:: sum
  - ## Recent
    {{query (task #Expense)}}
    tine.view:: table
    tine.fields:: at=date;category=ref;amount=number
  - ## Budgets
    {{query (task #Budget)}}
    tine.view:: table
    tine.fields:: category=ref;amount=number;formula.spent=number;formula.remaining=number
```

- **Even a grid of dashboards.** A block with `tine.view:: grid` lays its children
  out 2-D; if those children are view blocks, you get a **spatial dashboard wall** —
  the TreeSheets idea (ADR 0023) applied to dashboards.
- **Durable.** The shipped persistent query **workspaces** make a dashboard survive
  restart; giving it a title materializes it as an ordinary query page — so an
  exploratory dashboard and a saved one are the same object.

So **nothing is a "dashboard" in the code.** A dashboard is a page of `tine.view::`
blocks, and any sheet becomes one by switching its view — or by nesting it under a
dashboard page. One rule, everywhere.

### 3.3 Task tracking and kanban

Task tracking is the `board` view (shipped, ADR 0027) over task blocks. A task is a
block with a marker; the board groups them, and dragging a card writes the field
back.

```
- ## Sprint board
  {{query (and (task TODO DOING NOW WAITING) (page-tags #Work))}}
  tine.view:: board
  tine.group-by:: state
  tine.fields:: state=state;priority=priority;scheduled=date;deadline=date;assignee=ref
```

- **Columns** are the observed values of the group-by axis: `TODO`, `DOING`,
  `BLOCKED`, `WAITING`, `DONE`. Dragging a card between columns **writes the marker
  back** to the block (the shipped tag/marker write-back, ADR 0027), as one undo.
- **Group by anything**: `state` (default), `priority` (`A`/`B`/`C`), `page`
  (which page the task lives on), a `tag`, or a property (`assignee`, `area`). The
  **Group by** picker changes `tine.group-by::` in place.
- **WIP limits / counts**: a column header shows a count; a formula like
  `tine.formula.over_wip:: count_where(#Task, state == "DOING") > 3` renders a
  warning chip when a column exceeds its limit — config, no new code.
- **Scoped boards**: filter by week, project, person, or priority with
  `tine.filter::` — e.g. `tine.filter:: deadline <= today() + "7d"` for a
  "due this week" board, or `tine.filter:: priority == "A"` for the critical lane.
- **The board and the calendar are the same tasks** (§6): a `DOING` card and a bar
  on the timeline are one block — no sync, no second list.

---

## 4. The workout model, in full

This section is the worked proof of the model. It shows the three concepts —
**vocabulary** (a catalogue), **template** (a recipe), **record** (the log) —
and how per-set granularity and per-exercise-type measurement extend with no new
code, using **multi-tag set subtypes**.

### 4.1 Three concepts, one mechanism

| Concept | What it is | Where it lives | Tag |
|---|---|---|---|
| **Vocabulary** | Catalogue of exercises you can pick from | `Exercises` page, a tree with `id::` | vocab node with `id::` |
| **Template** | A pre-built structure: which exercises, target sets/reps | `Workouts/<name>` page | `#WorkoutTemplate`, `#ExerciseTemplate`, `#SetTemplate` |
| **Record** | The actual logged session | `journals/YYYY_MM_DD.md` | `#Workout`, `#Exercise`, `#Set` |

### 4.2 The exercise vocabulary (the catalogue)

```
Page: Exercises

- Strength Training                        id:: aaa-111
  - Lower Body                             id:: aaa-222
    - Barbell Squat                        id:: aaa-333
      type:: Weight
      muscle_group:: Quads, Glutes
      equipment:: Barbell
      category:: Compound
    - Romanian Deadlift                    id:: aaa-444
      type:: Weight
      muscle_group:: Hamstrings, Glutes
      equipment:: Barbell
    - Leg Press                            id:: aaa-555
      type:: Weight
  - Upper Body                             id:: aaa-666
    - Bench Press                          id:: aaa-777
      type:: Weight
    - Pull-Up                              id:: aaa-888
      type:: Bodyweight
- Cardio                                    id:: bbb-111
  - Running                                 id:: bbb-222
    type:: Cardio
  - Rowing                                  id:: bbb-444
    type:: Cardio
- Core                                      id:: ccc-000
  - Plank                                   id:: ccc-111
    type:: Timed
- Mobility                                  id:: ddd-000
  - Hip Flexor Stretch                      id:: ddd-111
    type:: Duration
```

Every node has a stable `id::`. References use `((id))` and survive renames
(ADR 0043). The `type::` on the vocab node selects the **set subtype** when a
template or record is created.

### 4.3 The five set subtypes

Measurement needs differ by exercise. Each measurement pattern is its own tag with
its own `tine.fields::` schema and its own `formula.volume`:

**`#WeightSet`** — barbells, dumbbells, machines

```
tine.fields:: reps=number;weight=number;unit=ref;rpe=number;notes=text
tine.formula.volume:: reps * weight
```

**`#BodyweightSet`** — pull-ups, push-ups, dips

```
tine.fields:: reps=number;added_weight=number;unit=ref;rpe=number
tine.formula.volume:: reps * max(added_weight, 1)
```

**`#CardioSet`** — running, cycling, rowing, swimming

```
tine.fields:: duration=number;distance=number;unit_dist=ref;
              heart_rate=number;pace=text
tine.formula.volume:: distance
```

**`#TimedSet`** — planks, wall sits, dead hangs

```
tine.fields:: duration=number
tine.formula.volume:: duration
```

**`#AMRAPSet`** — CrossFit, circuits, metcons

```
tine.fields:: rounds=number;reps_per_round=number;duration=number;
              weight=number;unit=ref
tine.formula.volume:: rounds * reps_per_round
```

**Every set carries two tags:** `#Set` (the universal union view) plus exactly one
subtype (`#WeightSet`, `#CardioSet`, …; the typed view). Multi-class tagging does
the polymorphism: `#Set` sees all sets; the subtype sees only its kind.

**Unit-consistent totals.** Each subtype's `formula.volume` is its *native*
measure (kg·reps, distance, seconds) — handy within one subtype, but summing it
across mixed subtypes would add kilograms to seconds. So each subtype also exposes
`formula.weight_volume`: `reps * weight` for `#WeightSet`, `reps *
max(added_weight, 1)` for `#BodyweightSet`, and `0` for `#CardioSet` / `#TimedSet`
/ `#AMRAPSet`. Rollups that cross subtypes sum `weight_volume` (kg) or `duration`
(seconds), never a blind `volume`. A single exercise's sets share one subtype, so
its own `total_volume` stays unit-consistent.

### 4.4 The template (the recipe)

```
Page: Workouts/Leg Day A

- Leg Day A  #WorkoutTemplate
  type:: Strength
  estimated_duration:: 60
  - Barbell Squat  #ExerciseTemplate
    exercise:: ((aaa-333))
    order:: 1
    rest_sec:: 120
    - Set 1  #SetTemplate
      reps:: 8
      weight:: 100
      unit:: kg
    - Set 2  #SetTemplate
      reps:: 8
      weight:: 100
      unit:: kg
    - Set 3  #SetTemplate
      reps:: 8
      weight:: 100
      unit:: kg
    - Set 4  #SetTemplate
      reps:: 8
      weight:: 100
      unit:: kg
  - Romanian Deadlift  #ExerciseTemplate
    exercise:: ((aaa-444))
    order:: 2
    rest_sec:: 90
    - Set 1  #SetTemplate
      reps:: 10
      weight:: 80
      unit:: kg
    - Set 2  #SetTemplate
      reps:: 10
      weight:: 80
      unit:: kg
```

The `exercise:: ((aaa-333))` slots are vocabulary references. The numbers are
**targets**. Because the vocab node is `type:: Weight`, its sets become `#WeightSet`.

### 4.5 The record (the actual log)

"Start Workout" deep-copies the template into today's journal with **new block
IDs** and **tag transformations** (`#WorkoutTemplate`→`#Workout`,
`#ExerciseTemplate`→`#Exercise`, `#SetTemplate`→`#Set` **plus** the subtype tag
derived from the exercise's `type::`). The template is never mutated.

```
Journals/2026_12_14.md:

- Leg Day A  #Workout
  at:: 2026-12-14 07:30
  duration:: 65
  type:: Strength
  from_template:: ((leg-day-a-template-id))
  notes:: Felt strong today, added 5kg to squats
  - Barbell Squat  #Exercise
    exercise:: ((aaa-333))
    - Set 1  #Set  #WeightSet
      reps:: 8
      weight:: 100
      unit:: kg
      rpe:: 7
    - Set 2  #Set  #WeightSet
      reps:: 8
      weight:: 100
      unit:: kg
      rpe:: 8
    - Set 3  #Set  #WeightSet
      reps:: 6
      weight:: 100
      unit:: kg
      rpe:: 9
      notes:: Lost tightness on 7th, racked it
    - Set 4  #Set  #WeightSet
      reps:: 10
      weight:: 90
      unit:: kg
      rpe:: 8
  - Romanian Deadlift  #Exercise
    exercise:: ((aaa-444))
    - Set 1  #Set  #WeightSet
      reps:: 10
      weight:: 80
      unit:: kg
    - Set 2  #Set  #WeightSet
      reps:: 10
      weight:: 80
      unit:: kg
  - Calf Raises  #Exercise       ← added on the fly, was not in the template
    exercise:: ((aaa-999))
    - Set 1  #Set  #WeightSet
      reps:: 15
      weight:: 60
      unit:: kg
  - Core Finisher  #Exercise     ← a different measurement type, same session
    exercise:: ((ccc-111))
    - Round 1  #Set  #TimedSet
      duration:: 60
    - Round 2  #Set  #TimedSet
      duration:: 45
      notes:: Abs were on fire
```

Every measurement the user cares about is just a property on a block:

| Recorded | Property | Block |
|---|---|---|
| Session length | `duration:: 65` | `#Workout` |
| When | `at:: 2026-12-14 07:30` | `#Workout` |
| Kind | `type:: Strength` | `#Workout` |
| Reps in a set | `reps:: 8` | a `#Set` block |
| Weight in a set | `weight:: 100` | a `#Set` block |
| Units | `unit:: kg` | a `#Set` block |
| Effort | `rpe:: 8` | a `#Set` block |
| Which exercise | `exercise:: ((aaa-333))` | `#Exercise` |
| Plank seconds | `duration:: 60` | a `#TimedSet` |

The template saves retyping the structure. Everything else is adding properties to
blocks — the same act as `amount:: 42.50` on an expense.

### 4.6 Rollups: Set → Exercise → Workout

**`#Exercise`** rolls up its `#Set` children:

```
tine.fields:: exercise=ref;formula.total_sets=number;formula.total_reps=number;
              formula.total_volume=number;formula.weight_volume=number;
              formula.avg_weight=number;formula.max_weight=number
tine.formula.total_sets::    count(children)
tine.formula.total_reps::    sum(children, reps)
tine.formula.total_volume::  sum(children, formula.volume)        ← same-subtype sets only
tine.formula.weight_volume:: sum(children, formula.weight_volume)
tine.formula.avg_weight::    avg(children, weight)
tine.formula.max_weight::    max(children, weight)
```

For the Barbell Squat above: `total_sets = 4`, `total_reps = 32`,
`total_volume = 3,100 kg`, `weight_volume = 3,100 kg`, `avg_weight = 97.5`,
`max_weight = 100`.

**`#Workout`** rolls up its `#Exercise` children. Because a workout can mix
weight and timed exercises, it sums the **unit-consistent** metric
(`weight_volume`), not `total_volume`:

```
tine.fields:: at=datetime;duration=number;type=ref;
              formula.total_sets=number;formula.weight_volume=number;
              formula.total_seconds=number;formula.exercise_count=number
tine.formula.total_sets::      sum(children, formula.total_sets)
tine.formula.weight_volume::   sum(children, formula.weight_volume)
tine.formula.total_seconds::   sum(children, formula.total_volume) * 0  ← see note
tine.formula.exercise_count::  count(children)
```

For Leg Day A: `total_sets = 9`, `weight_volume = 5,600 kg`
(Squat 3,100 + RDL 1,600 + Calf 900), `exercise_count = 4`. The timed core
finisher contributes to `duration`/time, **not** to `weight_volume`.

Note the polymorphism: `tine.formula.weight_volume` on `#Exercise` sums
`formula.weight_volume` from children. Each `#Set` subtype exposes its own
`weight_volume` (reps×weight for weights, 0 for cardio/timed). A parent never adds
kilograms to seconds; if a workout needs a time total, it uses a metric that only
timed sets contribute to. (The `total_seconds` line above is illustrative of the
intent; the exact expression is settled at implementation.)

### 4.7 Live logging, step by step

At the gym, the user opens today's journal on a phone, taps "Start Leg Day A":

1. Outline appears with the template structure, tags transformed.
2. Set 1: edit `reps:: 8`, `weight:: 100`, `rpe:: 7`.
3. Set 2: edit `reps:: 8`, `weight:: 100`, `rpe:: 8`.
4. Set 3: edit `reps:: 6`, `rpe:: 9`; add `notes:: Lost tightness on 7th`.
5. Set 4: edit `reps:: 10`, `weight:: 90`, `rpe:: 8`.
6. Add calf raises: `Enter`, type `Calf Raises #Exercise`, `Enter` `Tab`, type
   `Set 1 #Set #WeightSet`, add `reps:: 15`, `weight:: 60`.
7. Add a plank finisher: `Core Finisher #Exercise`, then `Round 1 #Set #TimedSet`
   `duration:: 60`.

That's it. `#Set` table auto-populates, `#Exercise` shows per-exercise totals,
`#Workout` shows the session summary, the calendar shows the session at 07:30.

---

## 5. Domain schemas (a catalogue)

The point of this section: **the same primitives model wildly different domains
with zero new code.** Each domain is just a tag page with `tine.fields::` and
`tine.formula.<name>::`. All examples are plain Logseq markdown.

Units (`kg`, `mi`, `mg/dL`, `EUR`, `GB`, `°C`, …) are ordinary property values or
`measure` cells throughout; §9.8–§9.15 makes them **freely convertible** across
currency, length, metric, temperature, volume, data, and more — baked in, no
hand-rolled factors.

**Every schema below is open** (§2.5): a record may carry **more properties than
its `tine.fields::` names**, and those extras are always visible columns. Anything
with an unbounded number of rows — a bill's charges, a receipt's line items —
uses the **`#Charge` child-block pattern** (§2.6), so a bill can never have a line
the model cannot hold. Read these schemas as **patterns, not contracts**.

### 5.1 Expense / ledger (`#Expense`)

```
tine.fields:: amount=number;currency=ref;category=ref;from_account=ref;
              at=datetime;merchant=text;tx_id=text;
              tax_deductible=checkbox;reimbursed=checkbox;notes=text
tine.formula.month::   at.month
tine.formula.year::    at.year
tine.formula.usd_amount:: amount * rate(currency, "USD", at)
tine.formula.deductible_amount:: amount * coalesce(lookup(#Category, id, category, "tax_pct"), 0) / 100
```

```
- Lunch at L'Entrecôte  #Expense  #Business
  amount:: 42.50
  currency:: EUR
  category:: ((dining-out-id))
  from_account:: ((amex-id))
  at:: 2026-12-14 13:15
  merchant:: L'Entrecôte
  tx_id:: ch_3JkL9x...
  receipt:: ![receipt](../assets/receipt-20261214.jpg)
  tax_deductible:: true
```

- `amount` is **always positive**; a separate `type::` (see §5.2) carries
  direction. This avoids sign errors in aggregates (Open decision D4).
- `from_account::` / `to_account::` are optional references that give
  double-entry-style account tracking when used (Open decision D7).
- **Detail links.** An expense can point at a detailed document with
  `invoice:: ((id))` (an `#Invoice`, `#UtilityBill`, or `#Statement`, §2.8), and it
  can carry its **own line items** as `#Charge` / `#LineItem` children (§2.6) — so
  a receipt's rows are recordable without a schema change.

### 5.2 Income (`#Income`)

```
tine.fields:: gross=number;tax_withheld=number;currency=ref;source=ref;
              at=datetime;type=ref;tx_id=text;notes=text
tine.formula.net:: gross - tax_withheld
```

### 5.3 Asset / depreciation (`#Asset`)

```
tine.fields:: name=text;category=ref;purchase_price=number;currency=ref;
              purchased=date;useful_life_years=number;salvage_value=number;
              serial=text;warranty_until=date;condition=ref;location=ref
tine.formula.age_months:: (today() - purchased).days / 30.4375
tine.formula.current_value:: if(isEmpty(purchased), purchase_price,
    max(salvage_value, purchase_price -
        (purchase_price - salvage_value) *
        min(1, (today() - purchased).days / (useful_life_years * 365))))
tine.formula.monthly_depreciation:: (purchase_price - salvage_value) / (useful_life_years * 12)
tine.formula.warranty_remaining:: max(0, (warranty_until - today()).days)
tine.formula.warranty_expiring_soon:: !isEmpty(warranty_until) &&
    warranty_until <= today() + "30d"
tine.formula.fully_depreciated:: formula.current_value <= salvage_value
```

### 5.4 Holding / portfolio (`#Holding`, `#Price`)

Prices are a **separate tag** (a price database, per plain-text accounting) so the
holding never stores a stale price; the value is looked up on demand.

```
#Holding
tine.fields:: ticker=text;shares=number;avg_cost=number;currency=ref;
              asset_class=ref;broker=text;account=text
tine.formula.current_price::  lookup(#Price, ticker, ticker, "price", today())
tine.formula.market_value::   shares * formula.current_price
tine.formula.cost_basis::     shares * avg_cost
tine.formula.gain_loss::      formula.market_value - formula.cost_basis
tine.formula.gain_pct::       (formula.market_value / formula.cost_basis - 1) * 100
```

```
- AAPL close  #Price
  ticker:: AAPL
  price:: 248.13
  at:: 2026-12-13
  source:: Yahoo
```

### 5.5 Exchange rate (`#ExchangeRate`)

```
tine.fields:: pair=text;from=ref;to=ref;rate=number;as_of=date;source=text
```

```
- EUR/USD  #ExchangeRate
  from:: EUR
  to:: USD
  rate:: 1.0532
  as_of:: 2026-12-14
  source:: ECB
```

### 5.6 Loan / liability (`#Loan`)

```
tine.fields:: type=ref;principal=number;rate_pct=number;term_months=number;
              start_date=date;payment=number;currency=ref;lender=text;account=text
tine.formula.months_elapsed::  round((today() - start_date).days / 30.4375)
tine.formula.payment_calc::    pmt(rate_pct / 100 / 12, term_months, principal)
tine.formula.remaining_balance:: principal * pow(1 + rate_pct/100/12, formula.months_elapsed)
    - payment * ((pow(1 + rate_pct/100/12, formula.months_elapsed) - 1) / (rate_pct/100/12))
tine.formula.payoff_date::     start_date + term_months * "1m"
```

### 5.7 Inventory (`#Inventory`)

```
tine.fields:: name=text;category=ref;purchased=date;purchase_price=number;
              currency=ref;serial=text;warranty_until=date;condition=ref;
              location=ref;insured=checkbox;insurance_policy=ref;notes=text
tine.formula.warranty_status:: if(isEmpty(warranty_until), "",
    if(warranty_until < today(), "Expired",
    if(warranty_until < today() + "90d", "Expiring soon", "Active")))
```

### 5.8 Trip / transit / lodging (`#Trip`, `#Transit`, `#Lodging`)

```
#Trip
tine.fields:: start=date;end=date;destination=ref;budget=number;currency=ref;status=ref
tine.formula.days::    (end - start).days
tine.formula.spent::   sum(children, amount)          ← rolls up #Expense children linked to the trip
tine.formula.remaining:: budget - formula.spent

#Transit
tine.fields:: from=ref;to=ref;depart=datetime;arrive=datetime;duration=number;
              carrier=text;confirmation=text;mode=ref
tine.formula.duration_min:: (arrive - depart).minutes

#Lodging
tine.fields:: at=datetime;check_out=datetime;location=ref;confirmation=text;cost=number
```

### 5.9 Location (`#Location`)

```
tine.fields:: lat=number;lon=number;address=text;google_place_id=text;
              timezone=text;type=ref;notes=text
```

### 5.10 Body metrics (`#BodyMetric`)

Weight and body composition are covered in full in the health catalogue at
[§5.24](#524-weight-and-body-composition-bodymetric). `#BodyMetric` is the same tag.

```
tine.fields:: at=datetime;weight=number;unit=ref;body_fat=number;
              muscle_mass=number;resting_hr=number;notes=text
```

### 5.11 Habit (`#Habit`)

```
tine.fields:: at=date;type=ref;value=number;duration=number;unit=ref;notes=text
```

```
- Meditated  #Habit
  at:: 2026-12-14
  type:: Meditation
  duration:: 15
```

### 5.12 Media — movie / book / show (`#Movie`, `#Book`, `#Show`)

```
#Movie
tine.fields:: rating=number;director=ref;genre=ref;watched_on=date;runtime=number;notes=text

#Book
tine.fields:: author=ref;status=ref;rating=number;pages=number;started=date;finished=date;notes=text
```

### 5.13 Plant (`#Plant`)

```
tine.fields:: species=text;location=ref;acquired=date;watering_days=number;
              last_watered=date;last_fertilized=date;light=ref;notes=text
tine.formula.days_since_water:: (today() - last_watered).days
tine.formula.needs_water::     formula.days_since_water >= watering_days
```

### 5.14 Wine (`#Wine`)

```
tine.fields:: producer=text;vintage=number;region=ref;grape=ref;bottles=number;
              drink_by=number;rating=number;price=number;currency=ref;purchased=date;notes=text
tine.formula.drink_soon:: !isEmpty(drink_by) && today().year >= drink_by - 2
```

### 5.15 Car service (`#CarService`)

```
tine.fields:: vehicle=ref;at=date;mileage=number;service_type=ref;cost=number;
              shop=text;next_due_mileage=number;next_due_date=date;notes=text
tine.formula.service_due:: !isEmpty(next_due_mileage) && (vehicle.current_mileage) >= next_due_mileage
```

### 5.16 Job application (`#JobApplication`)

```
tine.fields:: company=text;role=text;applied=date;status=ref;recruiter=ref;
              salary_min=number;salary_max=number;currency=ref;notes=text
```

(The `status` field becomes a board group-by axis: Applied → Phone → Onsite → Offer.)

### 5.17 Pet care (`#PetCare`, `#PetMedication`)

```
#PetCare
tine.fields:: pet=ref;at=date;type=ref;weight=number;unit=ref;vet=ref;cost=number;notes=text

#PetMedication
tine.fields:: pet=ref;medication=text;given=date;next_due=date
```

(Recurring meds use §10: `SCHEDULED: <2026-12-01 +1m>`.)

### 5.18 Home item / lab result / learning (`#HomeItem`, `#LabResult`, `#Learning`)

```
#HomeItem
tine.fields:: room=ref;category=ref;brand=text;color=text;finish=text;
              purchased=date;quantity=text;notes=text

#LabResult
tine.fields:: at=date;test=ref;value=number;unit=ref;reference_range=text;
              lab=text;physician=ref;notes=text

#Learning
tine.fields:: course=ref;at=date;duration=number;type=ref;completed=checkbox;notes=text
```

### 5.19 Health and medical — the full catalogue

Health is the domain where people usually give up on note apps and buy a dedicated
tracker. It is also where block-level records shine most: a blood test, a weigh-in,
a medication dose, a symptom, and a mood entry all live in the **same day's
journal**, each with its own fields, and all roll up to charts. Every example below
is the same primitives again.

Governing rules for health data:

1. **Units are explicit** — a value carries its unit; nothing is unit-less.
2. **Reference ranges are data, not hardcoded** — a `#LabResult` carries its own
   `reference_low`/`reference_high`, so the in-range check is a formula.
3. **Derived, never stored** — trends, "in range", and rolling averages are
   computed; the source value is never rewritten.
4. **Sensitive by default** — these blocks live in the user's own graph; nothing
   leaves the device; charts are local (§13).

### 5.20 Blood panel (`#BloodPanel` + `#LabResult`)

One panel (a draw) with many results as **child blocks**:

```
- Blood draw — annual  #BloodPanel
  at:: 2026-12-10
  lab:: Quest Diagnostics
  fasting:: true
  physician:: ((dr-chen-id))
  notes:: Annual physical
  - Total cholesterol  #LabResult
    test:: ((total-chol-id))
    value:: 192
    unit:: mg/dL
    reference_low:: 0
    reference_high:: 200
  - LDL  #LabResult
    test:: ((ldl-id))
    value:: 118
    unit:: mg/dL
    reference_high:: 100
  - HDL  #LabResult
    test:: ((hdl-id))
    value:: 55
    unit:: mg/dL
    reference_low:: 40
  - Triglycerides  #LabResult
    test:: ((trig-id))
    value:: 130
    unit:: mg/dL
    reference_high:: 150
  - HbA1c  #LabResult
    test:: ((hba1c-id))
    value:: 5.2
    unit:: %
    reference_high:: 5.7
  - Vitamin D  #LabResult
    test:: ((vitd-id))
    value:: 28
    unit:: ng/mL
    reference_low:: 30
```

Schemas:

```
#BloodPanel
tine.fields:: at=date;lab=text;fasting=checkbox;physician=ref;notes=text;
              formula.abnormal_count=number
tine.formula.abnormal_count::  sum(children, formula.out_of_range)

#LabResult
tine.fields:: test=ref;value=number;unit=ref;reference_low=number;
              reference_high=number;notes=text;
              formula.in_range=checkbox;formula.out_of_range=checkbox
tine.formula.in_range::      (isEmpty(reference_low) || value >= reference_low)
                          && (isEmpty(reference_high) || value <= reference_high)
tine.formula.out_of_range::  !formula.in_range
```

A panel table flags abnormal rows; a per-test chart tracks the trend:

```
{{query (and (task #LabResult) (property test ((ldl-id))))}}
tine.view:: chart
tine.chart.type:: line
tine.chart.x:: parent.at
tine.chart.y:: value
tine.chart.annotations:: target:100
```

The `test:: ((ldl-id))` reference points into a **`Tests` vocabulary** (§11) — one
node per test with `units::`, `category::` (Lipid, Metabolic, Thyroid …), and a
default `reference_high::`. The result copies the range at draw time, so a later
range change never rewrites history.

**Unit conversion for labs.** A result records whatever unit its lab reported
(`mg/dL`, `mmol/L`, `µmol/L`, …). The `#Test` node also carries the
substance-specific `conversion_factor` (§9.12), so a `#LabResult` can display in the
user's preferred unit — `convert(value, unit, ((test)), test)` — without ever
guessing a molar-mass conversion. See §9.10–§9.12.

**Ranges are bands, not one low–high pair.** Real labs report *normal*, *optimal*,
*borderline*, and *critical* bands, and the normal band often depends on **sex** and
**age**. The `#Test` node holds the bands; the result **copies them at draw time**
(so a later change never rewrites history) and computes a `status`:

```
- Cholesterol, total  #Test
  id:: ((chol-id))
  category:: Lipid
  unit_si:: mmol/L
  unit_conventional:: mg/dL
  conversion_factor:: 0.02586
  normal_low:: 0
  normal_high:: 200
  optimal_high:: 180          ← tighter, "desirable"
  borderline_high:: 239
  critical_high:: 300
  # band variants resolved by the patient's sex / age
  - Female     #ReferenceRange
    sex:: F
    normal_high:: 200
  - Male       #ReferenceRange
    sex:: M
    normal_high:: 200
  - Child      #ReferenceRange
    age_max:: 19
    normal_high:: 170
```

On each `#LabResult`, the copied bands plus a derived status:

```
tine.fields:: test=ref;value=number;unit=ref;reference_low=number;reference_high=number;
              optimal_low=number;optimal_high=number;critical_low=number;critical_high=number;
              formula.status=ref;formula.abnormal=checkbox;formula.critical=checkbox
tine.formula.status::
    if(!isEmpty(critical_low)  && value <= critical_low,  "Critical low",
    if(!isEmpty(critical_high) && value >= critical_high, "Critical high",
    if(!isEmpty(reference_low)  && value < reference_low,  "Low",
    if(!isEmpty(reference_high) && value > reference_high, "High",
    if(!isEmpty(optimal_low)  && value < optimal_low,  "Suboptimal",
    if(!isEmpty(optimal_high) && value > optimal_high, "Suboptimal",
    "Normal"))))))
tine.formula.abnormal::  formula.status != "Normal"
tine.formula.critical::  formula.status == "Critical low" || formula.status == "Critical high"
```

- The `#BloodPanel` `formula.abnormal_count` (§5.20) rolls these up; add
  `formula.critical_count` for the rows that matter most.
- The panel table sorts abnormal and critical rows to the top; a `status` **cell
  colour** (green/amber/red) comes from the derivation, never stored.
- A `#ReferenceRange` child exists only where a variant is needed; with no variant,
  the test node's own bands apply. The engine picks the variant matching the
  patient's `sex`/`age` from a `#Patient` node (or the graph profile).
- **A missing band is not "normal."** An absent range renders an empty status, not
  a green one — the same honesty rule as everywhere else.

### 5.21 Blood pressure (`#BloodPressure`)

```
- BP morning  #BloodPressure
  at:: 2026-12-14 07:10
  systolic:: 122
  diastolic:: 78
  pulse:: 64
  arm:: Left
  position:: Seated
  notes:: After coffee, calm morning

tine.fields:: at=datetime;systolic=number;diastolic=number;pulse=number;
              arm=ref;position=ref;notes=text;formula.pulse_pressure=number
tine.formula.pulse_pressure:: systolic - diastolic
```

Chart both `systolic` and `diastolic` over time (two series), with `target:120` /
`target:80` annotations. A `#BloodPressure` table grouped by day with an `avg`
aggregate gives the "is this controlled?" view a doctor asks for.

### 5.22 Blood glucose (`#Glucose`)

```
- Fasting glucose  #Glucose
  at:: 2026-12-14 07:00
  value:: 96
  unit:: mg/dL
  context:: Fasting        ← Fasting | Pre-meal | Post-meal | Random
  meal:: ((breakfast-id))

tine.fields:: at=datetime;value=number;unit=ref;context=ref;meal=ref
```

Group by `context`; chart `value` over time; a `#Glucose` board grouped by `context`
separates fasting from post-meal readings. (Any "in range" logic is user-authored
data — a formula the user writes — never Tine policy.)

### 5.23 Resting heart rate and HRV (`#HeartRate`)

```
- Morning HRV  #HeartRate
  at:: 2026-12-14 07:00
  resting_hr:: 52
  hrv:: 68
  unit_hrv:: ms
  notes:: Good recovery

tine.fields:: at=date;resting_hr=number;hrv=number;unit_hrv=ref;notes=text
```

Two charts (resting HR, HRV) sharing a date axis — the classic recovery view.
Weekly averages via a group-by on `formula.week` with an `avg` aggregate.

### 5.24 Weight and body composition (`#BodyMetric`)

```
- Morning weigh-in  #BodyMetric
  at:: 2026-12-14 07:00
  weight:: 82.5
  unit:: kg
  body_fat:: 15.2
  muscle_mass:: 38.1
  water_pct:: 56
  notes:: After a light breakfast

tine.fields:: at=datetime;weight=number;unit=ref;body_fat=number;
              muscle_mass=number;water_pct=number;notes=text
tine.formula.weight_kg:: convert(weight, unit, "kg")     ← §9.10, no hand-rolled factors
tine.formula.lean_mass::  formula.weight_kg * (1 - body_fat / 100)
```

Charts: weight (line, plus a 7-day rolling average via group-by + `avg`), body-fat %,
and lean mass. The smoothed line and the raw points are the same data, two views.
The `unit::` reference into the `Units` vocabulary means the same block can be
recorded in lb and charted in kg (§9.14).

### 5.25 Medications (`#Medication` + `#MedicationDose`)

```
- Atorvastatin  #Medication
  dose:: 20
  unit:: mg
  frequency:: Once daily
  route:: Oral
  prescriber:: ((dr-chen-id))
  started:: 2025-06-01
  refill_due:: 2027-01-01
  condition:: ((high-cholesterol-id))
  SCHEDULED: <2026-12-01 +1m>   ← recurring refill reminder via §10

- Took Atorvastatin  #MedicationDose
  at:: 2026-12-14 21:00
  medication:: ((atorvastatin-id))
  dose:: 20
  unit:: mg
  taken:: true
```

- The medication **definition** is a `#Medication` block (a vocabulary-like node
  with `id::`); each actual dose is a `#MedicationDose` record referencing it.
- Schema (Dose): `tine.fields:: at=datetime;medication=ref;dose=number;unit=ref;taken=checkbox;notes=text`
- A `#MedicationDose` table grouped by `medication` is an adherence log; a formula
  compares expected vs. recorded to flag missed doses.
- Recurring admin (§10 Series) generates virtual daily occurrences; posting one
  creates a `#MedicationDose` fact — never a silent duplicate.

### 5.26 Symptoms and conditions (`#Symptom` + `#Condition`)

```
- Headache  #Symptom
  at:: 2026-12-14 15:30
  severity:: 4               ← 1–10
  duration_min:: 90
  location:: Frontal
  triggers:: ((screen-time-id))
  relief:: ((ibuprofen-id))
  condition:: ((migraine-id))
  notes:: Came on after 3h of screen time

- Migraine  #Condition
  status:: Active            ← Active | In remission | Resolved
  diagnosed:: 2021-03-01
  diagnosed_by:: ((dr-chen-id))
  notes:: With aura, ~2/mo
```

- Schema (Symptom): `tine.fields:: at=datetime;severity=number;duration_min=number;location=ref;triggers=ref;relief=ref;condition=ref;notes=text`
- Severity charts over time; a `#Symptom` table grouped by `location` or `triggers`
  reveals patterns; a `condition::` reference ties episodes to a diagnosis.

### 5.27 Mood and mental health (`#Mood`)

```
- Evening check-in  #Mood
  at:: 2026-12-14 22:00
  mood:: 7                   ← 1–10
  anxiety:: 3
  energy:: 6
  focus:: 7
  sleep_quality:: 8
  notes:: Good day, productive morning

tine.fields:: at=datetime;mood=number;anxiety=number;energy=number;
              focus=number;sleep_quality=number;notes=text
```

Charts: mood/anxiety/energy as multi-series lines; a weekly scope gives averages.
`#Mood` pairs naturally with `#BodyMetric` and `#Sleep` in one dashboard (§5.30).

### 5.28 Sleep (`#Sleep`)

```
- Sleep — night of Dec 13  #Sleep
  date:: 2026-12-13
  bedtime:: 2026-12-13 23:15
  wake:: 2026-12-14 06:45
  duration_min:: 450
  quality:: 8
  awake_count:: 2
  notes:: Woke once for water

tine.fields:: date=date;bedtime=datetime;wake=datetime;duration_min=number;
              quality=number;awake_count=number;notes=text
tine.formula.duration_hr:: formula.duration_min / 60
```

Chart duration and quality over time; group by `formula.week` for weekly averages.
Sleep duration can be pulled into a recovery or workout view with
`lookup(#Sleep, date, at, "duration_min")`.

### 5.29 Vaccinations, allergies, visits (`#Vaccination`, `#Allergy`, `#Visit`)

```
- COVID-19 booster  #Vaccination
  at:: 2026-10-01
  vaccine:: ((covid-id))
  dose_number:: 4
  lot:: XY123
  site:: Left deltoid
  administered_by:: ((pharmacy-id))
  next_due:: 2027-10-01

- Penicillin  #Allergy
  substance:: ((penicillin-id))
  reaction:: Hives
  severity:: Moderate
  confirmed:: 2018-05-01
  notes:: Avoid beta-lactams

- Annual physical  #Visit
  at:: 2026-12-10
  provider:: ((dr-chen-id))
  reason:: Annual physical
  cost:: 175
  currency:: USD
  reimbursed:: true
  follow_up:: 2027-12-10
  notes:: Ordered annual labs (see #BloodPanel)
```

Schemas:
```
#Vaccination  tine.fields:: at=date;vaccine=ref;dose_number=number;lot=text;site=ref;administered_by=ref;next_due=date
#Allergy      tine.fields:: substance=ref;reaction=text;severity=ref;confirmed=date;notes=text
#Visit        tine.fields:: at=date;provider=ref;reason=text;cost=number;currency=ref;reimbursed=checkbox;follow_up=date;notes=text
```

`#Vaccination.next_due` and `#Visit.follow_up` are dates the **calendar** (§6) shows
automatically; `#Allergy` is a reference list a symptom or medication can link to.

### 5.30 The health dashboard

One page, all live, all local:

```
Page: Dashboards/Health

- ## Weight trend
  {{query (task #BodyMetric)}}
  tine.view:: chart
  tine.chart.type:: line
  tine.chart.x:: at
  tine.chart.y:: weight
  tine.chart.aggregate:: avg

- ## Blood pressure
  {{query (task #BloodPressure)}}
  tine.view:: chart
  tine.chart.type:: line
  tine.chart.x:: at
  tine.chart.y:: systolic
  tine.chart.series:: formula.bp_pair
  tine.chart.annotations:: target:120

- ## Recent labs (abnormal first)
  {{query (task #LabResult)}}
  tine.view:: table
  tine.fields:: test=ref;value=number;unit=ref;formula.in_range=checkbox
  tine.sort-by:: formula.in_range asc

- ## Current medications
  {{query (task #Medication)}}
  tine.view:: table
  tine.fields:: dose=number;unit=ref;frequency=ref;refill_due=date

- ## Upcoming (vaccines, refills, follow-ups)
  {{query (or (task #Vaccination) (task #Medication) (task #Visit))}}
  tine.view:: table
  tine.fields:: next_due=date;refill_due=date;follow_up=date
```

Everything here is computed from blocks the user typed into journals — no separate
health app, no export, no cloud. The same blocks appear on the calendar as
appointments and reminders, and the trend charts read the same rows as the tables.

### 5.31 Utilities and consumption (electricity, gas, water)

A utility is a **meter** you read over time, a **tariff** that turns consumption
into money, and a **bill** that ties the two together — and the bill is *also* an
`#Expense`, so it lands in the financial dashboard (§8) for free. Nothing here is
utility-specific: `#Meter` / `#Tariff` / `#UtilityBill` model **any** metered
service.

### 5.32 Meters and readings (`#Meter`, `#MeterReading`)

```
- Home electricity meter  #Meter
  kind:: Electricity
  unit:: kWh
  meter_no:: 1-2-3-4-5
  location:: ((home-id))
  provider:: ((utility-provider-id))
  account:: 123456789

- Electricity reading  #MeterReading
  meter:: ((home-elec-id))
  at:: 2026-12-01
  reading:: 48320          ← cumulative meter value
  unit:: kWh
```

```
#Meter
tine.fields:: kind=ref;unit=ref;meter_no=text;location=ref;provider=ref;account=text
#MeterReading
tine.fields:: meter=ref;at=date;reading=number;unit=ref;formula.consumption=number
tine.formula.consumption:: reading - lookup(#MeterReading, meter, meter, "reading", at, "before")
```

`consumption` = this reading minus the **previous** reading for the same meter
(§9.3's `lookup` gains a direction option, `"before"`, for exactly this). A missing
previous reading renders an **empty** consumption cell — never a fake zero.

### 5.33 Tariffs — rates, slabs, taxes, fees (`#Tariff`)

A tariff is a rating plan as data, versioned by `effective_from` (§9.11):

```
- Electricity tariff 2026  #Tariff
  utility:: Electricity
  effective_from:: 2026-04-01
  rate_per_unit:: 8.20          ← currency per kWh
  unit:: kWh
  currency:: INR
  fixed_charge:: 120
  slabs:: 0-100=3.50;101-300=5.20;301-1000=8.20;1000+=9.10
  tax_name:: GST
  tax_pct:: 18                  ← percentage tax (GST)
  surcharge_pct:: 2             ← e.g. electricity duty
  processing_fee:: 15           ← flat per bill
```

- **Slab rates** let the energy charge be computed band by band (`slabs::`).
- `tax_pct` and `surcharge_pct` are **percentage** charges (GST, electric duty);
  `fixed_charge` and `processing_fee` are flat; all are **data the user edits**.
- A tariff is selected by `effective_from ≤ period_end`, so historical bills keep
  the rate in force then (§9.11) — never retroactively repriced.

### 5.34 The bill (`#UtilityBill`) — and it is also an `#Expense`

```
- Electricity bill — Nov 2026  #UtilityBill  #Expense
  utility:: Electricity
  period_start:: 2026-11-01
  period_end:: 2026-11-30
  consumption:: 342
  unit:: kWh
  tariff:: ((elec-tariff-2026-id))
  currency:: INR
  amount:: 2440.40            ← energy charge (slab-rated)
  fixed:: 120
  surcharge:: 51.21
  tax:: 469.49                ← GST 18%
  fees:: 15
  total:: 3096.10
  category:: ((housing-utilities-id))
  at:: 2026-12-05
  bill_pdf:: ![bill](../assets/elec-2026-11.pdf)
  paid:: true
```

Because the block also carries `#Expense`, it appears in the expense ledger and the
financial dashboard automatically — **one block, two tables** (§2.3). Multi-class
tagging is what makes the utilities view and the money view the same record.

Derived, so the numbers are honest and recomputable:

```
tine.fields:: utility=ref;period_start=date;period_end=date;consumption=number;
              unit=ref;tariff=ref;currency=ref;amount=number;fixed=number;
              surcharge=number;tax=number;fees=number;total=number;paid=checkbox;
              formula.energy_charge=number;formula.tax_amount=number;
              formula.total_check=number;formula.unit_rate=number
tine.formula.energy_charge::  consumption * lookup(#Tariff, utility, utility, "rate_per_unit", period_end)
tine.formula.tax_amount::     (amount + fixed + surcharge)
                            * lookup(#Tariff, utility, utility, "tax_pct", period_end) / 100
tine.formula.total_check::    amount + fixed + surcharge + formula.tax_amount + fees
tine.formula.unit_rate::      total / consumption
```

- **Every component is a column**: energy, fixed, surcharge, tax, fees. The bill is
  never a single opaque total.
- `total_check` **flags drift**: when the stored `total` disagrees with the sum of
  the components, the cell shows ⚠ — a real error the user sees, never a silent
  correction. (`slab_cost(consumption, slabs)` replaces the multiply above when a
  slab-rate tariff applies; the exact helper name is settled at implementation.)

**A bill can never have a line the model cannot hold.** When a bill prints charges
the fixed columns do not name (a new levy, a one-off penalty, meter rent, a rebate),
record each as a **`#Charge` child block** (§2.6) and let `formula.total` derive
from the children (`sum(children, amount)`). The scalar columns are a convenience
for the common case; the child list is the unbounded, authoritative one. Nothing a
future bill prints can surprise the schema — see the worked example in §2.7.

### 5.35 Consumption over time (the graphs)

Consumption is a first-class time series — chart it like anything else (§13):

```
- ## Electricity (kWh/month)
  {{query (task #MeterReading)}}
  tine.view:: chart
  tine.chart.type:: bar
  tine.chart.x:: formula.month
  tine.chart.y:: formula.consumption
  tine.chart.aggregate:: sum
  tine.chart.series:: meter

- ## Cost per unit
  {{query (task #UtilityBill)}}
  tine.view:: chart
  tine.chart.type:: line
  tine.chart.x:: period_end
  tine.chart.y:: formula.unit_rate
  tine.chart.series:: utility
```

- **kWh per month**, **m³ per month**, **cost per unit**, and **seasonal comparison**
  (this November vs. last) — all query + chart, no special UI.
- `formula.unit_rate` reveals when a bill's effective price jumped: a rate change, a
  slab crossing, or a bad reading — visible at a glance.

### 5.36 Gas and water — the same three tags

```
- Gas reading  #MeterReading
  meter:: ((gas-id))
  at:: 2026-12-01
  reading:: 1284.5
  unit:: m3

- Water bill — Nov 2026  #UtilityBill  #Expense
  utility:: Water
  consumption:: 14
  unit:: m3
  tariff:: ((water-tariff-id))
  amount:: 336
  fixed:: 60
  tax:: 71.28                  ← e.g. 18% or a water cess
  total:: 467.28
  at:: 2026-12-05
```

Gas and water reuse the **identical** `#Meter` / `#MeterReading` / `#Tariff` /
`#UtilityBill` tags — only `kind::` and `unit::` differ. One domain, three
utilities, zero new code.

### 5.37 The utilities dashboard

```
Page: Dashboards/Utilities

- ## This month per utility
  {{query (and (task #UtilityBill) (between at this-month-start this-month-end))}}
  tine.view:: table
  tine.group-by:: utility
  tine.fields:: consumption=number;unit=ref;amount=number;tax=number;total=number

- ## Electricity trend
  {{query (and (task #MeterReading) (property meter ((home-elec-id))))}}
  tine.view:: chart
  tine.chart.type:: bar
  tine.chart.x:: formula.month
  tine.chart.y:: formula.consumption
  tine.chart.aggregate:: sum

- ## Taxes & fees paid (YTD)
  {{query (task #UtilityBill)}}
  tine.view:: table
  tine.fields:: utility=ref;tax=number;fees=number;surcharge=number;total=number
```

Taxes and fees are queryable columns, so "how much GST did I pay on utilities this
year?" is a one-line query, and it feeds the tax report (§8).

### 5.38 The takeaway

Every one of these — finance, workouts, inventory, travel, media, plants, wine,
car care, jobs, pets, home, learning, utilities (electricity, gas, water) with
their tariffs/taxes/fees, and the full health catalogue above — is a tag page with
a schema and some formulas. There is no "wine module", no "pet-care module", no
"blood-panel module", no "utility-billing module". Over forty tagged domains in
this section are modelled with **zero new code**. The user invents a domain by
naming a tag, writing properties, and declaring `tine.fields::` when it earns its
keep.

Health (§5.19–§5.30) is the strongest proof: labs, blood pressure, glucose, HRV,
weight, medications, symptoms, mood, sleep, vaccines, allergies, and visits — the
exact set that pushes people into dedicated health apps — all land as blocks in the
day's journal, all queryable, all chartable (§13), all local. This is the whole
thesis of the document, demonstrated domain after domain.

---

## 6. The calendar pane

### 6.1 Architecture

A new **right-sidebar panel**, modelled on the existing Agent panel
(`src/components/AgentPanel.tsx`), which is the precedent for a lazy, expandable
right-hand pane.

```
RightSidebar
  ├─ Help / Contents      (existing)
  ├─ Agent                (existing, lazy-loaded)
  └─ Calendar             (NEW, lazy-loaded)
```

- **Toggle:** `Ctrl+Shift+C`, a topbar calendar icon, or the sidebar's actions menu.
- **Lazy-loaded:** CSS + JS chunk loads on first open; zero startup cost when unused
  (matches the Agent panel's pattern; the size ratchet is respected by living in
  new files — see §17).
- **Web Worker:** recurrence expansion, overlap detection, and multi-source query
  merging run off the main thread (same worker-relay pattern as the Agent SDK).
- **Settings:** a gear icon in the panel header opens §6.6 config.

### 6.2 Views

| View | Description | Navigation |
|---|---|---|
| **Month** | 6×7 CSS Grid. Days with events show dots. Timed items as coloured bars. Today highlighted. Multi-day spans as bars. | `←`/`→` month; click day → day view |
| **Week** | 7-column vertical timeline, hours on the Y axis. Timed items at correct vertical position, height ∝ duration. All-day items in a header row. | `←`/`→` week; scroll vertically for hours |
| **Day** | Single-column timeline. Overlap: side-by-side up to 3 concurrent; "N more" chip for 4+. Current-time red line. | `←`/`→` day; `T` = today |
| **Timeline** | Horizontal, scrollable, days as columns, items as bars. For trip/range planning. | Scroll horizontally; pinch-zoom density |

### 6.3 Data source

The calendar collects blocks from configurable sources. Config is a **settings
block** (Open decision D1: durable, syncable, plain text), not app-only state:

```
Config block (e.g. on a "Settings/Calendar" page):

tine.calendar.sources:: task: TODO DOING NOW; property: at; tags: #Event #Trip #Workout #Transit #BodyMetric; optional: #Expense #Habit
tine.calendar.horizon:: 3m
```

Date fields examined, in priority order:
1. `scheduled::` / `SCHEDULED: <date>`
2. `deadline::` / `DEADLINE: <date>`
3. `at::` property
4. `start::` property (for multi-day spans; paired with `end::`)

**Multi-day spans:** a block with both `start::` and `end::` (or `scheduled::` +
`deadline::`) renders as a background span across those days in month/week views.

**Filters:** per-source toggle chips in the panel header show/hide `#Workout`,
`#Trip`, etc. without editing the config.

### 6.4 The interaction model — drag, drop, resize (Google-Calendar-like)

The calendar is a **live editing surface**, not a read-only view. Every gesture
edits the block's **time property on its home page**, through the guarded save path
(ADR 0012), as **one undo step**. Hover previews; click navigates.

**Drag to move**
- Grab an item and drag: a translucent **ghost** follows the pointer and **snaps**
  to a grid (`tine.calendar.snap:: 15` → 15-minute steps; day steps in month view).
  Drop **commits one edit**; `Esc` cancels and the item returns.
- What changes depends on the item kind and the view:

| Item | Drag in month view | Drag in week/day view |
|---|---|---|
| Timed (`at::` / `SCHEDULED:`) | change the **date**, keep the time | change **date + time** |
| All-day (`date::`) | change the **date** | n/a (stays in the all-day band) |
| Multi-day span (`start::`+`end::`) | shift **both** by the same delta | same |
| Deadline (`DEADLINE:`) | move the deadline date (⚠ asks "move the task, or just the deadline?") | same |
| Virtual recurrence (§6.5) | see "recurring drags" below | same |

**Resize to change duration**
- Drag the **bottom edge** of a timed item → writes the new end (`tine.calendar.min_minutes:: 15`
  is the floor). Drag the **top edge** → moves the start, keeps the end.
- For an all-day span, dragging an edge moves `start::` or `end::` by a day.
- The stored form is whatever the block already uses — a `SCHEDULED:` clock time, an
  `at::` end, or a `start::`/`end::` pair — and the engine writes the **minimal
  edit** that expresses the new interval, touching no unrelated property.

**Drag across the all-day band ↔ the hour grid**
- Drag an all-day chip **into** the hour grid → the block gains a time (becomes
  timed). Drag a timed bar **into** the all-day band → it loses its time (becomes
  all-day). One property change each way.

**Drag to create**
- Drag across empty slots (week/day) → creates a block covering that interval
  (`at::`+`end::`, or `scheduled::`), then opens it for a title.
- Drag across days (month view) → creates a `start::`/`end::` span.
- Click an empty day/slot → quick-create popover: Event / Task / Expense / Workout /
  Body metric / **from template** (§12).

**Copy instead of move**
- `Alt`/`Option`-drag **duplicates** the block at the new time (a deep copy with a
  new `id::`, §12) instead of moving it — the original is untouched.

**Recurring drags (Google-like)**
- Dragging a **virtual occurrence** (§6.5) asks **"this occurrence only"** (posts a
  concrete block at the new time, leaves the rule), **"this and following"**, or
  **"all"** (edits the series block's `SCHEDULED:`). Default: **this occurrence
  only** — the least destructive, never a silent series rewrite.

**Conflicts while dragging**
- Overlaps are always allowed (real calendars overlap); the ghost shows a subtle
  clash tint and, if configured, a "1 conflict" hint — but a drop is **never
  blocked**.

**Undo & safety**
- Every gesture is **one undo**, through the base-revision-checked save. A concurrent
  external edit makes the drop fail with `stale` and the item **snaps back** — no
  silent overwrite (§18).

### 6.5 Recurring items

- Virtual occurrences render with a ⟳ icon, dashed border, and lighter opacity,
  visually distinct from concrete blocks.
- The horizon is configurable (`tine.calendar.horizon::`, default 3 months).
- Clicking a virtual occurrence offers "Post this occurrence" → creates a real
  block for that date (§10).
- Past occurrences never posted remain visible (dimmed); the user can post them
  retroactively or dismiss them.
- Virtual occurrences are **excluded** from aggregates and reports (§10.4).

### 6.6 Panel settings

| Setting | Values |
|---|---|
| Sources | which tags + properties feed the calendar (per-source enable) |
| Default view | month / week / day / timeline |
| First day of week | follows the existing Journals setting |
| Recurrence horizon | 1m / 3m / 6m / 1y |
| Show weekends | on / off |
| Timezone display | local only / local + destination |

### 6.7 Timezone and DST

- All dates are stored as plain ISO strings in properties (no TZ marker by default).
- The calendar displays in the user's **local** timezone, using the backend clock's
  measured offset (the existing "today" contract — ADR that settled backend-owned
  clock; see journals-tasks-scheduling template).
- A block with a location reference whose `#Location` node has `timezone::` shows
  the time in both local and destination timezone.
- DST transitions are handled by the date library; boundary tests are required
  (§18).

### 6.8 Overlap display

- Up to 3 overlapping timed items render side-by-side at fractional width.
- 4+ overlapping items show the first 2 + an "N more" chip that expands on click.
- All-day items stack in the all-day header row (3 visible + "N more").

### 6.9 All-day events, spans, and deadlines — the calendar is full of what you record

The calendar renders **live** from everything recorded; you never populate it by
hand. Four item kinds:

| Item kind | How it is recorded | How it shows |
|---|---|---|
| **Timed** | `at:: 2026-12-14 09:30` or `SCHEDULED: <2026-12-14 Mon 09:30>` | a bar at its hour, height ∝ duration |
| **All-day** | a date and **no time** (`date:: 2027-03-02`, or `at::`/`scheduled::` with a bare date) | a chip in the all-day band, above the hours |
| **Multi-day (span)** | `start:: …` + `end:: …` (a trip, an outage) | a bar spanning the days |
| **Deadline** | `DEADLINE: <2026-12-14 Mon>` | a distinct **due marker** (⚑), colour-coded by urgency |

- **All-day events** are `#Event` blocks with a date and no time:
  ```
  - Alex's birthday  #Event
    date:: 2027-03-02
    repeat:: yearly
  - Conference — Berlin  #Event
    start:: 2027-05-10
    end:: 2027-05-13
    location:: ((berlin-id))
  ```
  They appear in the week view's all-day row and as a dot/label in the month view —
  never on an hour line.
- **Deadlines are first-class.** A task can be *scheduled* **and** have a
  *deadline*; the calendar shows **both** — the work bar at its scheduled time and a
  ⚑ due flag on the deadline day, tinted green → amber → red as it approaches
  (`tine.calendar.deadline_tint:: 7d,2d`). "Deadlines this week" is a query.
- **Everything you record appears.** The sources (§6.3) union tasks, events,
  deadlines, `at::` records, and tags — so workouts, bills, meals, medications,
  trips, and body metrics all land on the timeline because they were *recorded*, not
  because anyone scheduled them:
  ```
  tine.calendar.sources:: task: TODO DOING NOW WAITING;
      property: at; tags: #Event #Trip #Workout #Transit #MealPlan #Medication #UtilityBill #BodyMetric
  ```
- **Full but never cluttered**: a day cell collapses overflow to "+3 more"; the panel
  header toggles per-source visibility (§6.6); all-day and timed bands scroll
  independently; deadline flags stay on the day and never overflow the hour grid.

### 6.10 Hover preview, click-through, and keyboard

**Hover → preview (no click needed)**
- Hovering an item shows a **preview popover** reusing Tine's existing block-preview
  card (the same one the shipped reference-count hover uses): the block's **rendered
  content**, its **time**, its **source page**, its tags/properties, and its
  reference count. It is read-only, and it is the quickest way to answer "what is
  this?" without opening anything.
- Hovering a **deadline flag** shows the task and its due-in time; hovering a
  **virtual occurrence** (§6.5) shows the recurrence rule.

**Click → go to the block on its page**
- Clicking an item **navigates the main pane to the block on its home page** (its
  journal or page), scrolls it into view, and flashes a highlight — exactly like
  opening a search result or a backlink. The source block is the anchor: the calendar
  is a view over it, never a copy.
- `Ctrl`/`Cmd`-click opens it in a **second pane** (the shipped split view) so you can
  keep the calendar in place.
- Right-click → Open in sidebar, Edit properties, **Duplicate**, Delete (trash),
  Change tag.

**Keyboard (full mouse parity)**
- With an item focused: `←`/`→` move a day; `↑`/`↓` move 15 min (or a day in month
  view); `Shift`+`←`/`→` extend/shrink by 15 min; `Enter` opens the block;
  `Cmd/Ctrl+D` duplicates; `Backspace` deletes (to trash); `Space` toggles `DONE` on
  a task.
- `N` (or the topbar `+`) opens quick-create on the focused slot (§6.4), including
  **from template** (§12).

**Accessibility & mobile**
- Every drag has a keyboard equivalent; each item is a focusable element with a role
  and an accessible name ("Dentist, Tue Dec 16, 09:00–10:00").
- **Touch:** long-press to pick up, drag with a follow-finger ghost, resize via a
  bottom handle with a ≥44 pt hit area, swipe left/right to change period, pinch to
  change density in the timeline view.

---

## 7. Geo-locations and travel

### 7.1 Design principle: don't compete with Google Maps

Google Maps wins at routing, traffic, transit directions, and place discovery.
Tine wins at organising the *data* — where you're going, when, what you're doing
there. The strategy:

1. **Store locations as data** — blocks with coordinates, addresses, notes.
2. **Paste from Google Maps** — parse a share URL for place name, coords, place ID.
3. **Display a tiny static map** — a lazy-loaded Leaflet/OSM tile for orientation.
4. **Link to Google Maps** — every location renders with an "Open in Maps" link.

### 7.2 Location blocks (`#Location`)

```
- Barcelona  #Location
  lat:: 41.3874
  lon:: 2.1686
  address:: Barcelona, Spain
  google_place_id:: ChIJ5TCOcRaYpBIRCmZHT5WNdes
  timezone:: Europe/Madrid
  type:: City

  - Sagrada Familia  #Location
    lat:: 41.4036
    lon:: 2.1744
    address:: C/ de Mallorca, 401, 08013 Barcelona
    type:: Attraction
```

Locations form a vocabulary (§11): other blocks reference them with
`location:: ((bcn-airport-id))`, and the same nodes carry `timezone::` used by the
calendar (§6.7).

### 7.3 Google Maps link parser

Paste either URL shape, get a `#Location` block:

```
https://maps.app.goo.gl/abc123
https://www.google.com/maps/place/Barcelona/@41.3874,2.1686,12z
```

Extracted: place name (from URL path or page title if fetchable), coordinates
(from the URL path), and Google place ID when present. Implementation is a paste
handler in the editor plus a `/location` slash command. No network call is
required for the coordinate case; title/place-ID enrichment is opt-in.

### 7.4 Inline map preview

- **Technology:** Leaflet (~40 KB gzipped) + OpenStreetMap tiles.
- **Lazy-loaded:** the Leaflet bundle loads only when a location block is first
  expanded/opened — never at startup.
- **Display:** a 300×200 px thumbnail with a marker; click to expand to full width.
- **Privacy:** tile requests go to `tile.openstreetmap.org`, putting the user's
  coordinates in the URL. Acceptable under OSM's policy, but the whole preview is
  a Settings toggle (Open decision D6). Off = coordinates shown as text.
- **Tile server:** configurable in Settings (for a self-hosted server).
- **Offline:** shows a placeholder with the coordinates as text.

### 7.5 Transit and travel times

```
- Flight BCN  #Transit
  from:: ((home-id))
  to:: ((bcn-airport-id))
  depart:: 2027-03-15 08:00
  arrive:: 2027-03-15 10:30
  duration:: 150
  carrier:: Vueling
  confirmation:: VY12345
  mode:: Flight
```

- The calendar shows transit blocks at their times with a travel icon.
- `from`/`to` reference `#Location` blocks; clicking shows the map preview.
- Duration formats: `duration:: 150` (minutes) or `duration:: 2h30m`; the derived
  `formula.duration_min:: (arrive - depart).minutes` is a fallback when `duration`
  is absent.
- **Commute tracking:** a daily `#Transit #Commute` block aggregates to monthly
  distance and average duration via the query engine.

### 7.6 Trip structure (`#Trip`)

```
- Barcelona Trip  #Trip
  start:: 2027-03-15
  end:: 2027-03-22
  destination:: ((barcelona-id))
  budget:: 2000
  currency:: EUR
  status:: Planning
  - Flight BCN out  #Transit
    from:: ((home-id))
    to:: ((bcn-airport-id))
    depart:: 2027-03-15 08:00
    arrive:: 2027-03-15 10:30
  - Hotel check-in  #Lodging
    at:: 2027-03-15 14:00
    location:: ((hotel-bcn-id))
    confirmation:: H7890
```

The calendar shows the trip as a multi-day span and the transit/lodging at their
times. `formula.spent` rolls up `#Expense` children linked to the trip
(§5.8), giving budget-vs-actual live.

### 7.7 Future: routing (deferred)

Optional later: OSRM or a self-hosted Valhalla for travel-time estimates. The
initial model relies on manual entry and Google Maps copy-paste. Deferred to
Phase 5+ and gated on user demand.

---

## 8. Financial portfolio and dashboards

### 8.1 A dashboard is a page of query blocks

There is no "dashboard widget engine". A dashboard is an ordinary page whose
blocks are queries rendered as tables, boards, or charts. Workspaces (shipped)
keep it durable across restart.

```
Page: Dashboards/Financial Overview

- ## Monthly Spending
  {{query (and (task #Expense) (between at this-month-start this-month-end))}}
  tine.view:: table
  tine.group-by:: category
  tine.fields:: amount=number;category=ref;at=date;formula.usd_amount=number

- ## Portfolio Summary
  {{query (task #Holding)}}
  tine.view:: table
  tine.fields:: ticker=text;shares=number;formula.market_value=number;formula.gain_pct=number

- ## Net Worth
  {{query (or (task #Asset) (task #Loan))}}
  tine.view:: table
  tine.group-by:: class
  tine.fields:: name=text;class=text;amount=number

- ## Spending Trend
  {{query (task #Expense)}}
  tine.view:: chart
  tine.chart.type:: bar
  tine.chart.x:: formula.month
  tine.chart.y:: formula.usd_amount
  tine.chart.aggregate:: sum

- ## Where the money went (share)
  {{query (task #Expense)}}
  tine.view:: chart
  tine.chart.type:: pie
  tine.chart.x:: category
  tine.chart.y:: formula.usd_amount
  tine.chart.aggregate:: sum
  tine.chart.show:: percent

- ## Portfolio mix (share)
  {{query (task #Holding)}}
  tine.view:: chart
  tine.chart.type:: donut
  tine.chart.x:: asset_class
  tine.chart.y:: formula.market_value
  tine.chart.aggregate:: sum
  tine.chart.show:: percent
```

### 8.2 Cross-table lookups

```
lookup(tag, match_key, match_value, return_key [, date_key])
```

| Example | Meaning |
|---|---|
| `lookup(#Price, ticker, ticker, "price", today())` | latest price for this ticker on/before today |
| `lookup(#ExchangeRate, pair, "EUR/USD", "rate", at)` | the rate for the expense's date |
| `lookup(#Category, id, category, "tax_pct")` | pull the category node's tax percent |

Resolution: the most recent record whose `date_key ≤ lookup_date`. No match → the
`null` value (never a silently-wrong 0). Memoised per (block, formula, data
revision). Lookups never write back; they are pure reads through the query engine.

### 8.3 Rollups

```
sum(children, expr)   count(children)   avg(children, expr)
min(children, expr)   max(children, expr)          [v2]
```

Direct children only in v1; recursive (descendants) deferred to v2. See §4.6 for
the worked example.

### 8.4 Financial formula functions

| Function | Purpose | Priority |
|---|---|---|
| `sln(cost, salvage, life)` | straight-line depreciation (alias of the §5.3 formula) | P1 |
| `pmt(rate, nper, pv)` | loan payment | P2 |
| `ipmt(rate, per, nper, pv)` | interest portion of a payment | P3 |
| `ppmt(rate, per, nper, pv)` | principal portion | P3 |
| `rate(from_currency, to_currency [, as_of])` | exchange-rate resolution (uses `#ExchangeRate`) | P1 |
| `pow(base, exp)` | exponentiation (needed for amortization) | P2 |
| `coalesce(a, b, …)` | first non-null | P1 |
| `(date1 - date2).days/.months/.years` | date difference | P0 |
| `date(y, m, d)` | construct a date | P2 |
| `sum_where(tag, predicate, field)` | filtered aggregate — budget actuals, envelope totals, portfolio by class (§8.7) | P1 |
| `count_where(tag, predicate)` | filtered count | P2 |
| `slab_cost(consumption, slabs)` | band-by-band energy/utility charge (§5.33) | P2 |
| `round(x, n)` | explicit rounding for money and units | P1 |
| `pct(x, total)` | share as a percentage (`x / total × 100`) — the "what % is what" number in a table | P1 |

### 8.5 Portfolio, budget, tax

- **Portfolio:** `#Holding` × `#Price` via `lookup` gives live market value and
  gain/loss (§5.4). Prices are a separate price database, as in plain-text
  accounting, so no stale price is ever stored on a holding.
- **Budget:** `#Budget` blocks (`category::`, `amount::`, `period::`) compared
  against actual `#Expense` totals via query aggregation.
- **Tax report:** filter `#Expense` by `tax_deductible:: true`, group by category,
  sum `formula.deductible_amount`.
- **Net worth:** a single query over `#Asset` and `#Loan`, grouped, with the two
  aggregate columns subtracted.

### 8.6 Why lookups are the keystone

Without `lookup()`, every domain is a silo. With it: an expense finds its currency
rate; a holding finds its price; a category node supplies its tax percent; a car
service finds the vehicle's current mileage. One function connects the tables.
This is the single biggest new formula capability, and the one that turns the tag
collection into a **relational** system.

### 8.7 Budgeting, envelopes, and fund allocation

A budget is a limit per category per period; actuals come from the expense ledger.
This needs a **filtered aggregate** function — `sum_where` / `count_where` — which
generalises the plain rollup (§9.4) to records matched by a predicate:

```
sum_where(tag, predicate, field)     count_where(tag, predicate)
```

```
- Groceries budget — Dec 2026  #Budget
  category:: ((groceries-id))
  period:: 2026-12
  amount:: 8000
  currency:: INR
  rollover:: false

tine.fields:: category=ref;period=text;amount=number;currency=ref;rollover=checkbox;
              formula.spent=number;formula.remaining=number;formula.pct=number
tine.formula.spent::      sum_where(#Expense, category == ((groceries-id)) && formula.month == period, amount)
tine.formula.remaining::  amount - formula.spent
tine.formula.pct::        formula.spent / amount * 100
```

- A budget board grouped by category, or a table sorted by `pct`, is the "where am
  I over?" view. `remaining < 0` flags over-spend in red — derived, never stored.
- **Rollover**: when `rollover:: true`, last period's `remaining` is added to this
  period's `amount` (a lookup on the previous `#Budget` for the same category).

**Envelopes / fund allocation** — the "allocate funds" pattern:

```
- Envelope: Groceries  #Envelope
  allocated:: 8000
  currency:: INR
  role:: Spending

- Allocate income — Dec 2026  #Allocation
  period:: 2026-12
  income:: ((salary-dec-id))
  - Envelope: Groceries  #AllocationLine
    envelope:: ((groceries-env-id))
    amount:: 8000
  - Envelope: Emergency fund  #AllocationLine
    envelope:: ((emergency-env-id))
    amount:: 15000
```

```
#Envelope       tine.fields:: name=text;allocated=number;currency=ref;role=ref
#Allocation     tine.fields:: period=text;income=ref;formula.total=number
                tine.formula.total:: sum(children, amount)
#AllocationLine tine.fields:: envelope=ref;amount=number;currency=ref
```

`sum_where(#AllocationLine, envelope == ((emergency-env-id)), amount)` gives each
envelope's running allocation; a validation formula flags when allocations exceed
income (an "unallocated" figure, never a silent overspend).

### 8.8 Financial goals and planning

```
- Emergency fund  #Goal
  target:: 600000
  currency:: INR
  target_date:: 2027-12-31
  saved:: 145000
  monthly:: 25000

tine.fields:: name=text;target=number;currency=ref;target_date=date;saved=number;
              monthly=number;priority=ref;formula.progress_pct=number;
              formula.months_left=number;formula.on_track=checkbox;formula.gap=number
tine.formula.progress_pct:: saved / target * 100
tine.formula.months_left::  (target_date - today()).months
tine.formula.on_track::     monthly * formula.months_left >= (target - saved)
tine.formula.gap::          max(0, (target - saved) - monthly * formula.months_left)
```

- A goals table with a progress bar per row, sorted by `gap desc`, is the plan.
- **Goal allocation** ties §8.7 to §8.8: an `#AllocationLine` can target a `#Goal`
  instead of an `#Envelope`, so "₹15k/month toward the emergency fund" is one record
  and the goal's `saved` can be derived (`sum_where(#AllocationLine, goal == …)`)
  rather than hand-typed.
- **Projected completion** uses `formula.months_left` and `monthly` — a chart of
  projected path vs. target line (§13), the classic "am I on track?" view.

### 8.9 Mutual funds, fixed deposits, and SIPs

Investments are `#Holding` (§5.4) specialised by instrument. NAVs and interest
rates are **dated records** (like `#Price`), so nothing stale is stored on a
holding and history is never rewritten.

```
- Axis Bluechip Fund   #MutualFund
  id:: ((axis-bluechip-id))
  amc:: Axis
  category:: Large Cap
  isin:: INF846K01EW2
  benchmark:: NIFTY 100

- Axis Bluechip — folio 123   #FundHolding
  fund:: ((axis-bluechip-id))
  units:: 412.551
  avg_nav:: 48.20

- Axis Bluechip NAV   #Nav
  fund:: ((axis-bluechip-id))
  nav:: 55.14
  at:: 2026-12-13
  source:: AMFI

#MutualFund   tine.fields:: name=text;amc=text;category=ref;isin=text;benchmark=text
#FundHolding  tine.fields:: fund=ref;units=number;avg_nav=number;folio=text;currency=ref;
                            formula.current_nav=number;formula.value=number;formula.gain=number;
                            formula.gain_pct=number
#Nav          tine.fields:: fund=ref;nav=number;at=date;source=text
tine.formula.current_nav:: lookup(#Nav, fund, fund, "nav", today())
tine.formula.value::       units * formula.current_nav
tine.formula.gain::        (formula.current_nav - avg_nav) * units
tine.formula.gain_pct::    (formula.current_nav / avg_nav - 1) * 100
```

**Fixed deposits** — interest and maturity are derived, never stored:

```
- HDFC FD 2026  #FixedDeposit
  bank:: HDFC
  principal:: 200000
  rate_pct:: 7.10
  start:: 2026-06-01
  tenure_months:: 24
  compounding:: Quarterly
  currency:: INR

tine.fields:: bank=text;principal=number;rate_pct=number;start=date;
              tenure_months=number;compounding=ref;currency=ref;
              formula.maturity=number;formula.maturity_date=date;
              formula.accrued_interest=number
tine.formula.maturity::        principal * pow(1 + rate_pct/100/4, 4 * tenure_months/12)
tine.formula.maturity_date::   start + tenure_months * "1m"
tine.formula.accrued_interest:: formula.maturity - principal
```

(`compounding::` selects the periods-per-year in `pow`; the exact branch is settled
at implementation.) **Maturity dates surface on the calendar** (§6) as reminders,
so an FD renewal is never missed.

**SIPs** (systematic investment plans) — a schedule that generates **virtual
occurrences** (§10), each posting a real `#FundPurchase`:

```
- Axis Bluechip SIP  #SIP
  fund:: ((axis-bluechip-id))
  amount:: 10000
  frequency:: Monthly
  start:: 2026-01-05
  status:: Active
  SCHEDULED: <2026-01-05 Mon +1m>

#SIP            tine.fields:: fund=ref;amount=number;frequency=ref;start=date;status=ref;
                              formula.annual=number
tine.formula.annual:: amount * 12
#FundPurchase   tine.fields:: fund=ref;units=number;nav=number;amount=number;at=date
```

Posting a SIP occurrence records the units bought at that day's NAV (a `#Nav`
lookup), which feeds `#FundHolding.avg_nav` over time. A SIP schedule appears on the
calendar as a recurring item; missed months are visible, never silently skipped.

**Planning view** — a `#PortfolioPlan` sets target allocation by `asset_class`
(equity/debt/gold/cash); actuals come from `sum_where(#Holding, asset_class == …,
formula.market_value)`; a formula shows the drift per class, and a chart shows
target vs. actual — the rebalancing view.

### 8.10 AI receipt and bill ingestion (OCR)

This is where the notes agent (`.plans/agent/`) meets LifeOS. The agent already
handles image attachments and vision models through OpenRouter; here it becomes a
**bookkeeper**.

Flow:

1. **Drop** a receipt, invoice, or utility-bill image/PDF into the graph (as an
   asset) or onto the agent panel.
2. **Extract** — the vision model reads merchant, date, currency, line items,
   subtotal, tax (name + amount + rate), fees, and total. For a utility bill it also
   reads the meter reading / consumption and period.
3. **Map** — the agent proposes the right tag(s) and category via the vocabulary
   (`#Expense`, or `#UtilityBill #Expense` for a utility) and resolves the category
   reference from a small rules set (merchant → category).
4. **Propose** — it creates a **draft** block with a full tax/fee breakdown, the
   total, and the asset linked (`receipt:: ![receipt](…)`), shown on an **approval
   card** with the extracted fields and the raw image side by side.
5. **Approve** — on approval the block is written through the guarded path
   (ADR 0012), tagged, and the asset referenced. On rejection nothing is written.

Rules (all consistent with the agent plan's default-deny posture):

- **Never auto-write a financial record.** Every ingestion is an approval.
- **The total is recomputed** from the line items and compared to the printed total;
  a mismatch is shown, not hidden (§5.34's `total_check`).
- **The image is always attached** to the record as evidence (like `receipt::` in
  §5.1), so a future audit re-reads the source.
- **Tax/fees are structured**, not a single number: `tax_name::`, `tax_pct::`,
  `tax::` land as separate columns so the tax report (§8) works.
- **Confidence is surfaced**: low-confidence fields are highlighted for review.
- Works for expenses, utility bills, invoices, and (with the Mealie plan) grocery
  receipts that decompose into shopping items.

This is the same pattern as "add this receipt" in the agent tools, made concrete for
money: **OCR → structured draft → human approval → guarded write → evidence
attached.** The result feeds the ledger, the utilities dashboard, the budget
actuals, and the tax report with no re-typing.

---

## 9. Formula engine, units, and conversions

The existing formula DSL (ADR 0028): a JS-flavored typed expression subset, one
lexer + Pratt parser in `src/sheet/formula/`, errors as values, memoised per
(block, formula, data revision). LifeOS extends it with new functions, three new
value types, and a **baked-in unit/conversion system**. Everything here is
**additive**; no existing expression changes meaning.

### 9.1 New value types

| Type | Produced by | Supports |
|---|---|---|
| `duration` | subtracting two dates, or a duration literal (`"7d"`) | `.days`, `.months`, `.years`, `.minutes`, arithmetic with dates |
| `ref` | a `((block-id))` property resolved to its vocabulary node | used as a lookup key; renders as a display path |
| `measure` | a value-with-unit (`weight=measure`, `82.5 kg`) or `convert()` | `convert()`, arithmetic within a dimension, unit-aware display (§9.8) |

### 9.2 Date arithmetic

```
(at - purchased).days            → 703       (integer)
(at - purchased).months          → 23.1      (decimal months)
(at - purchased).years            → 1.93      (decimal years)
(arrive - depart).minutes        → 150
today() + "30d"                  → a date 30 days out
date(2026, 12, 14)               → a date
```

Two dates subtracted produce a `duration`; a chained unit extracts a number. Same
grammar as `.round()` on numbers — method chaining on typed values.

### 9.3 Lookup

```
lookup(tag, match_key, match_value, return_key [, date_key [, direction]])
```

- **Resolves** through the existing query engine, not a new index.
- **Date-aware:** with `date_key`, picks the most recent match whose date ≤ the
  reference date; equal dates → highest file-order wins (deterministic).
- **Direction:** an optional `"before"` / `"after"` selects the nearest match
  *before* or *after* the reference date — used for meter consumption (the previous
  reading, §5.32) and any previous-row lookup.
- **Memoised** per (block, formula, data revision); the engine returns matched
  blocks and the value is projected client-side, consistent with aggregation.
- **Cycle-safe:** lookups that form a cycle evaluate to a `#CYCLE` error (§9.6).

### 9.4 Rollup

```
sum(children, expr)   count(children)   avg(children, expr)
min(children, expr)   max(children, expr)          [v2]
```

- Direct children of the current block (bounded: the block's own subtree).
- `expr` is evaluated in each child's context; non-numeric children are skipped
  and counted, disclosed like the existing sum/skip reporting.
- Bounded: O(children); warn above a configurable count, mirroring the v1
  cell-count warn.
- **Filtered variants** `sum_where` / `count_where` (§8.7) extend the same idea to
  records matched by a predicate across the graph — the basis for budget actuals,
  envelope totals, and portfolio-by-class. Both are bounded and memoised like the
  plain rollup.

### 9.5 Financial

```
rate(from, to [, as_of])     → number   (uses #ExchangeRate; see §9.11)
sln(cost, salvage, life)     → number   (straight-line per year)
pmt(rate, nper, pv)          → number
ipmt(rate, per, nper, pv)    → number   [P3]
ppmt(rate, per, nper, pv)    → number   [P3]
pow(base, exp)               → number
coalesce(a, b, …)            → first non-null
```

`rate()` selects the most recent `#ExchangeRate` on or before `as_of`; a missing
or ambiguous rate is a visible error, **never zero** (per the storage-sync
contract and `docs/future/online-exchange-rates.md`).

### 9.6 Cycle detection and errors

- Formulas that reference formulas form a DAG; a cycle is detected at bind time
  and every member evaluates to a `#CYCLE` error (existing ADR 0028 rule).
- Lookups that reference other blocks' formulas extend the dependency graph across
  blocks; the same cycle detection applies, across the lookup edges.
- Every error is a **value** (renders a ⚠ chip with the message on hover), never
  thrown, never written to disk.

### 9.7 Money precision

Monetary totals use exact decimal arithmetic with explicit rounding (per the
storage-sync contract). Float drift must never change a ledger total. `toFixed(n)`
and a `round(x, n)` helper are the rounding primitives.

### 9.8 Units as data — the `measure` field type

A value can carry a unit. Two shapes are supported:

1. **Paired properties** (the current form): `weight:: 82.5` + `unit:: kg`. Best for
   queries and formulas, since each is a plain column.
2. **The `measure` field type**: `weight=measure` in `tine.fields::` — a value and
   its unit in one typed cell, e.g. `weight:: 82.5 kg`. The parser stores
   value + unit; the cell renders the number and a unit chip.

Either way the unit is **data**, never implicit. `convert()` and the display
preference (§9.14) read it. A bare number with no unit is treated as the
dimension's base unit, with a visible "assumed base" note — never a silent guess.

### 9.9 The dimension registry (baked in)

The engine ships a built-in registry of units grouped by **dimension**. Within a
dimension any unit converts to any other; **across** dimensions conversion refuses
(unless a substance-specific factor is given, §9.12). This is what makes "currency,
length, metric — all kinds of conversions" work with no setup.

| Dimension | Base | Examples baked in |
|---|---|---|
| length | m | mm, cm, m, km, in, ft, yd, mi, nmi |
| mass | kg | mg, g, kg, t, oz, lb, st, tonne |
| volume | L | ml, cl, dl, L, m³, tsp, tbsp, cup, fl oz, pt, qt, gal (US/UK) |
| area | m² | mm², cm², m², ha, km², in², ft², yd², acre |
| time | s | ms, s, min, h, d, wk |
| speed | m/s | m/s, km/h, mph, kn |
| temperature | K | °C, °F, K (affine: factor + offset) |
| pressure | Pa | Pa, kPa, bar, psi, mmHg, atm, Torr |
| energy | J | J, kJ, cal, kcal, Wh, kWh |
| power | W | W, kW, hp, PS |
| digital | B | B, KB, KiB, MB, MiB, GB, GiB, TB, TiB |
| angle | rad | deg, rad, grad, turn |
| concentration | (mass/volume) | mg/dL, g/L, mg/L, µg/mL |
| currency | — | resolved by dated records, not a factor (§9.11) |

Linear units are a single factor to the base; temperature is **affine** (a factor
and an offset); currency is not a factor at all but a lookup into dated records.
The registry is data — inspectable in Settings → Units, extensible per §9.13.

### 9.10 The conversion functions

```
convert(value, from_unit, to_unit [, as_of])   → number | measure
to_base(value, unit)                            → number  (in the dimension base)
to_unit(value, unit, target)                    → measure
dimension(unit)                                 → text ("length", "currency", …)
compatible(unit_a, unit_b)                      → checkbox
```

```
convert(82.5, "kg", "lb")        → 181.88
convert(10, "km", "mi")          → 6.2137
convert(100, "km/h", "mph")      → 62.137
convert(180, "cm", "ft")         → 5.9055
convert(20, "C", "F")            → 68
convert(1, "cup", "ml")          → 236.588
convert(1500, "MB", "GiB")       → 1.4305
convert(1, "EUR", "USD", at)     → dated rate (§9.11)
convert(192, "mg/dL", "mmol/L", ((chol-id)))   → substance-specific (§9.12)
```

Errors are values: an unknown unit, a cross-dimension pair, or a missing
rate/factor renders a ⚠ chip naming the problem — **never a silent wrong number**
(the ADR 0028 rule, applied to units).

### 9.11 Currency and dated conversions

Currency is time-varying, so it is not a factor. It resolves through **dated
conversion records** — the `#ExchangeRate` block (§5.5), generalised:

```
- EUR/USD  #ExchangeRate
  from:: EUR
  to:: USD
  rate:: 1.0532
  as_of:: 2026-12-14
  source:: ECB
```

`convert(x, "EUR", "USD", at)` and `rate("EUR", "USD", at)` both select the most
recent record with `as_of ≤ at`, then multiply. Missing or ambiguous → ⚠, never
zero (§9.5). The same dated-record mechanism serves **any** conversion that
changes over time: a fuel-price series, a tax rate by year, a custom index, a
historical rent. One shape, many uses.

### 9.12 Substance-specific conversions (the health trap)

`mg/dL → mmol/L` is **not** a pure unit conversion — it needs the analyte's molar
mass, and it differs per substance (cholesterol ≠ glucose ≠ creatinine). Tine
never guesses. A `#Test` vocabulary node (used by `#LabResult`, §5.20) carries the
factor, so the conversion is explicit, per-substance, and user-visible:

```
- Cholesterol, total  #Test
  id:: ((chol-id))
  category:: Lipid
  unit_si:: mmol/L
  unit_conventional:: mg/dL
  conversion_factor:: 0.02586     ← mg/dL → mmol/L, for cholesterol
```

`convert(192, "mg/dL", "mmol/L", ((chol-id)))` → `4.97`. Without the node it
**refuses** ("no conversion factor for mg/dL → mmol/L"), rather than inventing one.
This is the same discipline as price/rate records: a generic engine plus an
authoritative, user-visible factor for the cases where a generic rule would lie.

### 9.13 User-defined units

The built-in registry is the default; a **`Units` vocabulary** (§11) extends it:

```
Page: Units
- scoop  #Unit
  id:: ((scoop-id))
  dimension:: mass
  factor:: 30            ← 1 scoop = 30 g
  symbol:: scoop
  aliases:: sc, scoops
- dash  #Unit
  id:: ((dash-id))
  dimension:: volume
  factor:: 0.616         ← 1 dash ≈ 0.616 ml
  symbol:: dash
- kWh  #Unit
  id:: ((kwh-id))
  dimension:: energy
  factor:: 3600000       ← 1 kWh = 3.6 MJ (energy; named for utilities)
  symbol:: kWh
  aliases:: kwh, kilowatt-hour
- therm  #Unit
  id:: ((therm-id))
  dimension:: energy
  factor:: 105506000     ← 1 therm ≈ 105.5 MJ (natural gas)
  symbol:: therm
- IU/L  #Unit              ← a lab unit that is NOT a physical dimension
  id:: ((iu-l-id))
  dimension:: enzyme_activity
  factor:: 1
  symbol:: IU/L
- mIU/L  #Unit
  id:: ((miu-l-id))
  dimension:: hormone
  factor:: 1
  symbol:: mIU/L
- cells/uL  #Unit
  id:: ((cells-ul-id))
  dimension:: cell_count
  factor:: 1
  symbol:: cells/µL
  aliases:: cells/uL, /uL
```

- `factor` is to the dimension base; affine units also carry `offset`.
- A user `#Unit` whose `symbol` (or an alias) matches a built-in **overrides** it;
  the override is listed in Settings → Units so it is never a surprise.
- Custom units work in `convert()`, in a `measure` cell, and in display.
- Because the registry lives in the graph, it **syncs with the notes** and
  round-trips as plain markdown.
- **Lab units are often not a physical dimension.** `IU/L`, `mIU/L`, `cells/µL`,
  `µmol/L`, `ng/mL` do not always convert to each other without a substance factor
  (§9.12). Declare them with their **own** `dimension::` (`enzyme_activity`,
  `hormone`, `cell_count`, …) so the engine converts within that family when a
  factor is known and otherwise **leaves them alone — never invents a conversion**.
- **Utility units slot in the same way.** `kWh`, `therm`, `m³`, `L`, `gallon`,
  `MMBtu` are all ordinary units; a utility bill's consumption is a `measure`, and
  `convert()` turns `therm` to `kWh` or `m³` to `L` for comparisons.

### 9.14 Display units ("baked in")

Conversions are cheap and derivable, so the graph has a **preferred display unit
per dimension** (Settings → Units). The data is never rewritten; only the rendering
changes:

```
tine.units.length:: km      ← show lengths in km (or mi)
tine.units.mass:: kg
tine.units.temp:: C
tine.units.volume:: ml
tine.units.currency:: USD
```

A `measure` cell (or a `number` + `unit::` pair) renders converted into the
preferred unit, with the **stored** value on hover. So a graph can record
`weight:: 181.88 lb` and display "82.5 kg" — or the reverse — per the user's
choice, remembered across sessions and devices (it is a plain `tine.*` scalar, so
it syncs with the graph).

### 9.15 Worked conversions — the whole point

| Need | Expression | Result |
|---|---|---|
| Currency | `convert(amount, currency, "USD", at)` | €42.50 → $44.76 at the entry-date rate |
| Length | `convert(distance, "km", "mi")` | 10 km → 6.21 mi |
| Metric ↔ imperial | `convert(1, "cup", "ml")` | 1 cup → 236.59 ml |
| Temperature | `convert(20, "C", "F")` | 20 °C → 68 °F |
| Body weight | `convert(weight, unit, "kg")` | 181.88 lb → 82.5 kg |
| Lab | `convert(value, "mg/dL", "mmol/L", test)` | substance-specific (§9.12) |
| Storage | `convert(1.5, "GB", "GiB")` | 1.5 GB → 1.397 GiB |
| Custom | `convert(2, "scoop", "g")` | 2 scoops → 60 g |
| Speed | `convert(100, "km/h", "mph")` | 100 km/h → 62.14 mph |
| Area | `convert(5000, "m2", "acre")` | 5,000 m² → 1.236 acre |

These appear as computed columns, in filters, in chart axes, and in the cell
itself. One registry, one function, every dimension — currency, length, metric,
temperature, volume, data, angle, and user-defined units. Baked in.

Formula dimension tokens are ASCII-safe (`m2`, `km/h` has an alias `kmh`) so a
`tine.*` scalar and a property line stay round-trip safe; the display name is
"m²". The registry maps symbol ↔ spoken name ↔ aliases.

---

## 10. Recurring entities — the Series model

### 10.1 Design

A **Series** is a block with `SCHEDULED:` + a repeater. It produces **virtual
occurrences** forward in time but **never** creates real blocks automatically. The
user explicitly **posts** an occurrence. This prevents recurring rules from
inflating ledger totals — the exact hazard plain-text accounting's "periodic
transactions" solve by generating virtual postings.

### 10.2 Repeater syntax

The existing Logseq repeaters (`+`, `.+`, `++`) are reused, extended with an
optional weekday list:

| Repeater | Behaviour |
|---|---|
| `+1m` | monthly from the base date |
| `+1w` | weekly from the base date |
| `+1y` | yearly |
| `+3d` | every 3 days |
| `+1w Mon,Wed,Fri` | weekly on specific weekdays (new) |
| `.+1m` | monthly from the last **posted** date |
| `++1m` | monthly, catch up on missed occurrences |

The three existing meanings of `+` / `.+` / `++` for *task completion* are
preserved; the Series model does not change task semantics, it only reads the
same repeater to place virtual occurrences on the calendar.

### 10.3 Posting an occurrence

When the user clicks "Post" on a virtual occurrence:

1. A new block is created in the occurrence date's journal (created lazily if absent).
2. Relevant properties are copied from the series block (`amount::`, `category::`, …).
3. The new block gets `series:: ((series-block-id))` as a backlink.
4. If the repeater is a `.+` type, the series block's `SCHEDULED:` date advances.
5. The whole operation is a single undo step, through the guarded write path.

### 10.4 Ledger integrity

Virtual occurrences are **excluded** from aggregates, reports, and ledger totals.
Only posted (concrete) blocks count. A virtual occurrence is a *plan*; a posted
occurrence is a *fact*. The two are never summed together.

### 10.5 Concurrency and idempotency

- Posting the same occurrence twice is refused (a second block for the same
  series+date is detected and blocked, or offered as an explicit duplicate).
- Two windows editing the same series are serialised by the page's base-revision
  check; a stale post fails with `stale`, not a silent double-write.
- No automatic posting is assumed anywhere.

### 10.6 Example

```
- Rent  #Expense  #Recurring
  amount:: 1800
  category:: ((rent-id))
  SCHEDULED: <2026-12-01 Tue +1m>
```

The calendar shows rent on the 1st of every month as a virtual occurrence. Posting
December's creates a concrete `#Expense` for 2026-12-01; the series keeps producing
future occurrences. The ledger total counts the posted ones only.

---

## 11. The vocabulary system

### 11.1 What a vocabulary is

A **vocabulary** is a page where blocks form a hierarchical choice tree, each node
carrying a stable `id::`. It is the curated list a `ref` field picks from — a
dropdown, but file-native and rename-safe.

```
Page: Categories

- Food                        id:: 6650b2a1-…
  - Groceries                 id:: 6650b2a2-…
    tax_pct:: 0
  - Dining Out                id:: 6650b2a3-…
    tax_pct:: 50
    - Restaurants             id:: 6650b2a4-…
    - Fast Food               id:: 6650b2a5-…
- Transport                   id:: 6650b2b1-…
  - Fuel                      id:: 6650b2b3-…
- Housing                     id:: 6650b2c1-…
  - Rent                      id:: 6650b2c2-…
  - Utilities                 id:: 6650b2c3-…
    - Electricity             id:: 6650b2c4-…
    - Internet                id:: 6650b2c6-…
```

Records reference nodes with `((block-id))`:
`category:: ((6650b2a4-…))` → displays "Food › Dining Out › Restaurants".

### 11.2 Why block references, not page names

Chosen in `data-model.md` (option A), and preserved here:

1. **Rename safety** — renaming "Dining Out" updates every reference, because the
   reference is the block ID (ADR 0043 reference evidence).
2. **Reorganisation** — moving "Restaurants" under a new parent changes the display
   path everywhere, without touching referencing blocks.
3. **One page per vocabulary** — no namespace pollution; categories on one page,
   currencies on another, exercises on another.
4. **Stable identity** — the `id::` never changes; the display name changes freely.

### 11.3 Vocabulary nodes are ordinary blocks

A node can hold properties and tags like any block. This is what lets a category
carry `tax_pct:: 50`, a currency carry `symbol:: €`, or an exercise carry
`type:: Weight` (which selects the set subtype, §4.3). A `lookup(#Category, id,
category, "tax_pct")` then pulls the node's value into an expense formula (§5.1).

### 11.4 The picker UI

A `ref` field opens a hierarchical autocomplete:

```
User types: "din"
Suggestions:
  Food › Dining Out
  Food › Dining Out › Restaurants
  Food › Dining Out › Fast Food
```

- Searches the whole vocabulary tree, matching at any level.
- Shows the ancestor path for disambiguation.
- On selection, inserts `((block-id))`; the cell renders the display path.

### 11.5 Missing and deleted references

If a referenced node is deleted:

- The property still holds `((block-id))`.
- The cell renders "⚠ Missing: (last known name)" with the raw id.
- A tooltip: "This category was deleted. Click to reassign."
- Aggregates group missing references under "Unknown".
- Bulk reassign: "Reassign all 'Missing: Dining Out' → 'Food › Eating Out'".

If the vocabulary page is read-only or unwritable: references still *display* from
cache, but editing refuses with a visible error; no dangling reference is created
and no data is silently changed (the `data-model.md` rule).

---

## 12. The template system

### 12.1 What a template is

A template is a page holding a block tree tagged with `*Template` tags. "Start
from template" **deep-copies** the tree into the target location with **new block
IDs** and **tag transformations**. The template itself is never mutated.

### 12.2 Tag transformations

| Template tag | Becomes | On |
|---|---|---|
| `#WorkoutTemplate` | `#Workout` | the root block |
| `#ExerciseTemplate` | `#Exercise` | child blocks |
| `#SetTemplate` | `#Set` **+ the subtype** from the exercise's `type::` | leaf blocks |
| `#ExpenseTemplate` | `#Expense` | the root block |
| `#TripTemplate` | `#Trip` | the root block |
| `#TaskTemplate` | `#TODO` (a real task) | checklist children |

The set-subtype derivation is the one piece of intelligence: the template's
`exercise::` vocabulary reference is resolved, its `type::` read, and the right
`#WeightSet` / `#CardioSet` / `#TimedSet` tag applied to each copied set. If the
vocab node is missing, the copy falls back to `#Set` alone and surfaces a warning.

### 12.3 Copy semantics

- **New block IDs** for every copied block (no shared mutable identity with the
  template — the `data-model.md` rule).
- **Property copy** is verbatim except for the tag transformation and an optional
  `from_template:: ((template-block-id))` backlink.
- **`id::` on referenced vocabulary nodes is preserved** (references are identity,
  not copies).
- One **undo step** for the whole copy; guarded write throughout.

### 12.4 Template kinds

- **Workout templates** — `Workouts/<name>` pages (§4.4). "Start workout" copies
  to today's journal.
- **Expense/recurring templates** — `Templates/Expenses` page; a `#ExpenseTemplate`
  with a `SCHEDULED:` repeater (§10).
- **Trip templates** — `Templates/Trips`; a `#TripTemplate` with a checklist of
  `#TaskTemplate` children.
- **Any template** — the mechanism is generic; a user can template anything.

### 12.5 Entry points

- A "Start from template" button on a template page.
- A `/template` slash command (picker of template pages).
- The calendar quick-create can offer template-based creation.

### 12.6 Safety

Templates are read-only sources: starting a workout never edits the template. If
the template page cannot be read, the action refuses with a visible error rather
than producing a partial copy.

---

## 13. The chart view

### 13.1 A chart is a view, not a feature

Once data is typed and queryable, a chart is just another face of the same result
set — the third face beside table and board (§3). It shares the query engine, the
`tine.fields::` schema, and the derived columns. No new query path, no new data.

```
{{query (and (task #Set #WeightSet) (property exercise "Barbell Squat"))}}
  tine.view:: chart
  tine.chart.type:: line
  tine.chart.x:: date
  tine.chart.y:: weight
  tine.chart.aggregate:: max
```

### 13.2 Chart configuration

All config is `tine.*` scalars, parsed in the same config family as the rest (§3.1):

| Property | Meaning | Example |
|---|---|---|
| `tine.chart.type::` | shape | `line` / `bar` / `area` / `scatter` / `pie` / `donut` |
| `tine.chart.x::` | horizontal axis — for `pie`/`donut`, the **category** (slice) field | `date`, `category`, `asset_class` |
| `tine.chart.y::` | vertical axis — for `pie`/`donut`, the **value** aggregated per slice | `amount`, `formula.market_value` |
| `tine.chart.series::` | split into multiple lines | `exercise` |
| `tine.chart.aggregate::` | combine multiple values per category | `max` / `min` / `avg` / `sum` / `first` / `last` |
| `tine.chart.show::` | slice labels | `value` (absolute) / `percent` (share of total) |
| `tine.chart.annotations::` | markers | `max`, `latest`, `target:100` |
| `tine.chart.legend::` | legend position | `right` / `bottom` / `none` |
| `tine.sort-by::` | ordering | `date asc`, `formula.sum desc` |

**Pie and donut share the same config as everything else:** `x` is the category,
`y` is the value, `aggregate` rolls multiple rows into each slice, `show:: percent`
prints each slice's share, and `tine.filter::` scopes the set. "What % of my
spending is what" is therefore one small block — see below.

### 13.3 Worked examples

**Squat weight over time (line, one series)**

```
tine.view:: chart
tine.chart.type:: line
tine.chart.x:: date
tine.chart.y:: weight
tine.chart.aggregate:: max
tine.chart.annotations:: max
```

**Squat vs. deadlift (line, two series)**

```
{{query (and (task #Set #WeightSet)
        (or (property exercise "Barbell Squat")
            (property exercise "Romanian Deadlift")))}}
tine.view:: chart
tine.chart.type:: line
tine.chart.x:: date
tine.chart.y:: weight
tine.chart.aggregate:: max
tine.chart.series:: exercise
```

**Weekly training volume (bar)**

```
{{query (task #Workout)}}
tine.view:: chart
tine.chart.type:: bar
tine.chart.x:: formula.week
tine.chart.y:: formula.total_volume
tine.chart.aggregate:: sum
```

**Body weight (line)**

```
{{query (task #BodyMetric)}}
tine.view:: chart
tine.chart.type:: line
tine.chart.x:: at
tine.chart.y:: weight
```

**Monthly spending (bar)**

```
{{query (task #Expense)}}
tine.view:: chart
tine.chart.type:: bar
tine.chart.x:: formula.month
tine.chart.y:: formula.usd_amount
tine.chart.aggregate:: sum
```

**Spending by category (pie) — "what % of my expenses is what"**

```
{{query (task #Expense)}}
tine.view:: chart
tine.chart.type:: pie
tine.chart.x:: category
tine.chart.y:: amount
tine.chart.aggregate:: sum
tine.chart.show:: percent
tine.filter:: at >= today() - "30d"
```

**Portfolio allocation by asset class (donut) — "what % of my investments is what"**

```
{{query (task #Holding)}}
tine.view:: chart
tine.chart.type:: donut
tine.chart.x:: asset_class
tine.chart.y:: formula.market_value
tine.chart.aggregate:: sum
tine.chart.show:: percent
```

**Income by source (pie)**

```
{{query (task #Income)}}
tine.view:: chart
tine.chart.type:: pie
tine.chart.x:: source
tine.chart.y:: gross
tine.chart.aggregate:: sum
tine.chart.show:: percent
```

**Time by course (pie)** — the same mechanism, a non-money field

```
{{query (task #Learning)}}
tine.view:: chart
tine.chart.type:: pie
tine.chart.x:: course
tine.chart.y:: duration
tine.chart.aggregate:: sum
```

**Net-worth composition (donut)** — over the unified ledger (§2.8)

```
{{query (or (task #Asset) (task #Loan))}}
tine.view:: chart
tine.chart.type:: donut
tine.chart.x:: class
tine.chart.y:: amount
tine.chart.aggregate:: sum
```

**Any categorical field is a pie.** Whatever you tag-and-field becomes a slice set:
`#UtilityBill` by `utility`, `#Expense` by `merchant`, `#Set` by `exercise`, `#Wine`
by `region`, `#Plant` by `light`, `#Symptom` by `location`. There is no new code
per chart — only a new `tine.chart.x::`.

| Question | `x` (category) | `y` (value) | type |
|---|---|---|---|
| % of expenses by category | `category` | `amount` | `pie` |
| % of investments by class | `asset_class` | `formula.market_value` | `donut` |
| % of income by source | `source` | `gross` | `pie` |
| % of study time by course | `course` | `duration` | `pie` |
| % of utility cost by utility | `utility` | `total` | `pie` |

### 13.4 Personal bests

`tine.chart.annotations:: max` marks the all-time highest point on a line chart;
hovering shows the date and value ("110 kg on 2026-12-16"). A `#Set` table grouped
by `exercise` with `formula.max_weight` is the tabular PR view; the chart is the
visual one. Both read the same blocks.

### 13.5 Implementation

- **Cartesian charts (line/bar/area/scatter):** [uPlot](https://github.com/leeoniya/uPlot)
  — ~40 KB gzipped, no dependencies, canvas-based, handles 10,000+ points at 60 fps.
  Chosen over Chart.js (heavier) and D3 (too low-level).
- **Pie / donut:** a tiny **built-in SVG renderer** (~2 KB, no dependency) — uPlot has
  no pie. It is the same data adapter (category → slice, value → arc), so a pie is
  the same query as the table beside it. Slices support `show:: percent`, a legend,
  and click-through to the underlying records.
- **Share/percent** is computed from the aggregated slices (each slice ÷ total × 100)
  and is also exposed as a formula `pct(x, total)` (§8.4) for tables — so the same
  "% of spending" figure is available as a chart slice **or** a table column.
- **Lazy-loaded:** the bundle loads only when a `tine.view:: chart` block first
  renders — zero startup cost, same pattern as the Agent panel and the calendar.
- **Data:** the same query result that already feeds the table; the chart adapter
  maps columns to axes and applies the aggregate/series split.
- **Insertion:** the List/Table/Board switcher gains a Chart entry; the block's
  `tine.view::` is set, and default `tine.chart.*` properties are seeded from the
  current schema (x = first date column, y = first number column).
- **Honesty:** if x/y cannot be mapped, the chart renders a visible "configure
  chart" panel rather than a guessed plot.

### 13.6 Composition with everything

- Charts read derived columns, so `formula.total_volume`, `formula.gain_pct`,
  `formula.current_value` all plot.
- Charts read lookups, so portfolio value (`lookup` a price) plots.
- Charts read rollups, so workout volume (`sum(children, …)`) plots.
- A dashboard is a page mixing tables and charts (§8.1).

---

## 14. What is hardcoded vs. what you define

The user asked, explicitly: *nothing is hardcoded, right?* This section is the
answer, in table form.

| The code provides (generic primitives) | You define (your data) |
|---|---|
| A block can carry `#tags` | `#Expense`, `#Workout`, `#Wine`, `#Plant` — any name |
| A block can carry `key:: value` properties | `amount:: 42.50`, `reps:: 8`, `rating:: 4.5` |
| A tag page can declare `tine.fields:: name=type` | which columns, which types — you choose |
| `tine.formula.name:: expr` computes a value | `tine.formula.volume:: reps * weight` — you write it |
| `((block-id))` resolves to a display path | you build the vocabulary tree |
| The calendar collects blocks with date fields | you configure which tags/properties feed it |
| Templates deep-copy block trees | you design the template structure |
| A chart/pie renders a query result | you choose x, y, series, aggregate, type, show |

| Hardcoded in the code | Why | Changeable? |
|---|---|---|
| The `tine.fields::` grammar (`name=type;…`) | the parser must understand a shape | No — but the names/types are yours |
| The formula evaluator (`+ - * /`, `if`, `.round`, dates) | the math engine | No — but the expressions are yours |
| The view set (`table`/`board`/`grid`/`chart`/`calendar`) | the render substrates | No — but you pick the view per block |
| Tag write-back (add/remove `#tag` span-guided) | board drag needs it | No — but you pick the tags |
| The calendar collector's query call | it must query the graph | No — but you configure the sources |
| The vocabulary `id::` resolver | it must map id→path | No — but you build the trees |
| The template copy engine | it must copy with new IDs | No — but you design the trees |
| The chart adapter | it must map columns to axes | No — but you choose the mapping |

Everything *else* — every domain, schema, formula, vocabulary, template, chart —
is your data in your graph files. You type it, change it, delete it. No code
deploys; no feature request waits on a maintainer. "The model is tags = tables,
properties = columns, formulas = computed columns, vocabularies = dropdowns,
templates = copyable structures, charts = views. Apply to anything."

And the whole thing is **open-world** (§2.5): the code hardcodes *primitives*
(tags, properties, the schema grammar, the formula functions, the view substrates,
the child-block shape), but it never hardcodes a **domain** and never **closes** a
record. Any block may carry properties no schema names; any tag may gain fields;
any record may gain child lines (`#Charge`, §2.6). The one thing the code guarantees
is that **it will never fail to store what you type** — the surprise-proof rule.

---

## 15. Implementation plan

### 15.0 Ground rules

- **Order matters.** Implement and validate the *model* (vocabulary, formulas)
  before the *calendar*, and the calendar before *charts*. Nothing is claimed to
  work until its tests run.
- **Test on a copy of a graph**, never a real one, during development.
- **Guarded writes only** (ADR 0012); no new file-write path.
- **Ratchet-aware.** New files ≤ 1500 lines; seams into ratcheted files are 1–3
  lines (§17).
- **Lazy chunks.** Calendar, chart, and map bundles load only when used.
- **Feature flags.** The calendar and chart views sit behind
  Settings → Experimental, off by default, code lazy-loaded.
- **Integrate into the fork branch** (`fork/personal`), not upstream; the
  propose-don't-patch model of CONTRIBUTING does not apply to a personal fork.

### Phase 0 — Spikes and ADRs (no feature code, ~3–5 days)

| # | Task | Output |
|---|---|---|
| 0.1 | Confirm the current tag-table path (`tine.tag-table::`, `tine.fields::`) end to end on a copy | a written finding; fix nothing yet |
| 0.2 | Confirm the formula evaluator's extension points (`src/sheet/formula/`) and how memoisation keys off the data revision | a finding with exact function names |
| 0.3 | Confirm the right-sidebar/panel mount seam and the ratchet headroom (per the agent plan's table) | a touched-file list |
| 0.4 | Verify a Leaflet + uPlot lazy-chunk build under Vite (size, no CSP additions) | measured chunk sizes |
| 0.5 | Write ADRs: vocabulary references; the view set extension (chart/calendar); lookup/rollup formula semantics; the Series/posting model | 4 ADRs under `docs/adr/` |

**Exit:** ADRs written; all "how does X work internally" questions answered from
the tree; chunk sizes measured; touched-file list frozen.

### Phase 1 — Vocabulary and tag verification (~1.5 weeks)

**Goal:** prove the model end-to-end for one domain (expenses). A `#Expense`
block with a vocabulary category reference shows in a readable table.

| # | Task | New files | Depends |
|---|---|---|---|
| 1.1 | Verify/augment tag-table behavior for typed blocks | — | 0.1 |
| 1.2 | Vocabulary parser: walk a page's block tree, collect `id::` nodes | `src/vocab/parser.ts` | — |
| 1.3 | Vocabulary index: cached map id → display path; ancestor join with `›` | `src/vocab/index.ts` | 1.2 |
| 1.4 | `ref` cell renderer: resolve `((id))` → display path; missing → ⚠ state | extend `src/sheet/cells/*` | 1.3 |
| 1.5 | Vocabulary picker: hierarchical autocomplete component | `src/vocab/Picker.tsx` | 1.3 |
| 1.6 | `ref` cell editor: click opens picker; writes `((id))` via guarded write | extend `src/sheet/cells/*` | 1.5 |
| 1.7 | Missing-reference handling + bulk reassign | extend renderer | 1.4 |
| 1.8 | **Open-world table render**: declared columns, then observed strays (marked, first-seen order), plus an **Add property** control (§2.5) | extend table render | 1.1 |
| 1.9 | Tests: parser, index, path display, rename survival, missing ids, **stray columns visible** | `src/vocab/*.test.ts`, table tests | 1.2–1.4, 1.8 |
| 1.10 | **Task kanban**: `tine.group-by::` picker + column counts / WIP chip over tasks (§3.3) | extend board view | 1.1 |

**Exit criterion (tested on a copy):** create `#Expense` with
`category:: ((dining-id))`; the tag table shows "Food › Dining Out"; change it via
the picker; rename the vocab node and watch every reference follow; delete a node
and see the ⚠ reassign affordance. Also: add a property **no schema names** and
confirm it appears as a stray column with an **Add property** control (§2.5) — the
surprise-proof test.

### Phase 2 — Formula extensions (~2 weeks)

**Goal:** date arithmetic, lookup, rollup, exchange-rate, and depreciation work;
needed before any computed column is real.

| # | Task | New files | Depends |
|---|---|---|---|
| 2.1 | `duration` value type: `(d1 - d2).days/.months/.years/.minutes` | extend `src/sheet/formula/types.ts`, `eval.ts` | 0.2 |
| 2.2 | `lookup()` — resolve via the query engine, date-aware, memoised | `src/sheet/formula/functions/lookup.ts` | 1.3 |
| 2.3 | `sum/count/avg(children, …)` rollups | `src/sheet/formula/functions/rollup.ts` | — |
| 2.4 | `rate(from,to[,as_of])` over `#ExchangeRate` | `src/sheet/formula/functions/rate.ts` | 2.2 |
| 2.5 | `sln`, `pow`, `coalesce`, `round(x,n)` | `src/sheet/formula/functions/finance.ts` | — |
| 2.6 | Cross-block cycle detection across lookup edges | extend `eval.ts` | 2.2 |
| 2.7 | Exact-decimal money arithmetic check | extend `eval.ts` | — |
| 2.8 | `sum_where`/`count_where` filtered aggregates; `slab_cost` band rating | extend `src/sheet/formula/functions/rollup.ts` | 2.3 |
| 2.9 | `lookup()` direction `"before"`/`"after"` (previous-row values) | extend `src/sheet/formula/functions/lookup.ts` | 2.2 |
| 2.10 | Lab `#ReferenceRange` variant resolution (sex/age) | extend `src/vocab/index.ts` | 1.3 |
| 2.11 | Tests: each function, boundaries, error-as-value, cycles, filtered aggregates | `src/sheet/formula/*.test.ts` | 2.1–2.10 |

**Exit criterion:** `#Asset.current_value`, `#Expense.usd_amount`,
`#Workout.total_volume`, and `#Holding.gain_pct` all render as live columns; a
cyclic pair renders ⚠ on both; totals use decimal rounding.

### Phase 2b — Units and conversions (~1 week)

**Goal:** the baked-in registry plus `convert()` and the `measure` type
(§9.8–§9.15). Ships right after Phase 2 because every domain uses it.

| # | Task | New files | Depends |
|---|---|---|---|
| 2b.1 | Dimension registry: linear units (factor → base) + affine (temperature) | `src/units/registry.ts` | — |
| 2b.2 | `convert()/to_base()/to_unit()/dimension()/compatible()` | `src/units/convert.ts`, `src/sheet/formula/functions/units.ts` | 2b.1 |
| 2b.3 | `measure` field type: parser + cell render/editor | `src/units/measure.ts`, extend `src/sheet/cells/*` | 2b.1 |
| 2b.4 | Currency + any dated conversion via `#ExchangeRate`; wire `rate()`/`convert()` | extend `src/sheet/formula/functions/rate.ts` | 2b.2, 2.4 |
| 2b.5 | User `#Unit` overrides (`Units` vocabulary) | `src/units/custom.ts` | 2b.2 |
| 2b.6 | Substance-specific factors via `#Test` nodes (§9.12) | extend `src/units/custom.ts` | 2b.2 |
| 2b.7 | Display units setting (`tine.units.*`) per dimension | extend `src/units/registry.ts`, small Settings seam | 2b.3 |
| 2b.8 | Tests: every dimension, affine temperature, cross-dimension refusal, currency, substance-specific | `src/units/*.test.ts` | 2b.1–2b.7 |

**Exit criterion:** `convert()` works across currency, length, mass, volume, area,
speed, temperature, pressure, energy, power, data, and angle; a `#BodyMetric`
recorded in lb renders in kg; a lab result converts mg/dL→mmol/L **only** via a
`#Test` factor; a cross-dimension conversion shows ⚠, never a wrong number.

### Phase 3 — Calendar core (~2 weeks)

**Goal:** a working month + week calendar in the right sidebar, reading real graph
data.

| # | Task | New files | Depends |
|---|---|---|---|
| 3.1 | Calendar panel shell: SidebarItem, lazy import, toggle, empty state | `src/components/CalendarPane.tsx`, seam in `RightSidebar.tsx`, union in `ui.ts` | 0.3 |
| 3.2 | Month view: CSS Grid 6×7, day cells, event dots, today highlight | `src/calendar/MonthView.tsx` | 3.1 |
| 3.3 | Data collector: query engine call across configured sources; runs in a worker | `src/calendar/collector.ts`, `src/calendar/worker.ts` | 0.2 |
| 3.4 | Item rendering: coloured chips, click → navigate, colour by tag | `src/calendar/CalendarItem.tsx` | 3.2, 3.3 |
| 3.5 | Multi-day spans | extend `MonthView.tsx` | 3.4 |
| 3.6 | Week view: 7 columns, hour rows, timed positioning | `src/calendar/WeekView.tsx` | 3.3 |
| 3.7 | Quick create popover (task/event/expense/workout/metric) | `src/calendar/QuickCreate.tsx` | 3.2 |
| 3.8 | **Drag to move**: follow ghost, snap grid (`tine.calendar.snap::`), minimal-edit time write, undo, `stale` snap-back (§6.4) | `src/calendar/drag.ts` | 3.4 |
| 3.8b | **Resize** handles (top/bottom), min duration, cross-band all-day ↔ timed (§6.4) | extend `drag.ts`, `CalendarItem.tsx` | 3.8 |
| 3.9 | Panel settings (sources, view, horizon, weekends) | `src/calendar/Settings.tsx` | 3.1 |
| 3.10 | Calendar CSS in a new file (ratchet-safe) | `src/calendar/calendar.css` | 3.2–3.9 |
| 3.11 | **All-day band + deadline ⚑ markers + urgency tinting** (§6.9) | extend `MonthView.tsx`, `WeekView.tsx` | 3.4 |
| 3.12 | Tests: render, navigation, click-through, all-day/deadline, DST/leap boundaries | `src/calendar/*.test.ts` | 3.2–3.11 |

**Exit criterion:** calendar opens from the right sidebar, shows tasks + `at::`
blocks + `#Workout`/`#Event` in month view, click navigates to the block,
quick-create works, and **drag/resize rewrite only the time property as one undoable
edit** (including cross-band all-day ↔ timed), all writes guarded.

### Phase 4 — Calendar polish (~1.5 weeks)

| # | Task | New files | Depends |
|---|---|---|---|
| 4.1 | Day view: single-column, overlap side-by-side, "N more"; **also the journal day page's `Day` face** (ADR 0091) | `src/calendar/DayView.tsx`, `src/page/DayPageView.tsx` | P3 |
| 4.1b | Day view is an **editing surface**: click an empty slot → create + focus the inline editor; click a chip → edit inline (navigate via an explicit affordance); edit the time → re-slot (minimal `at::` write) | extend `src/calendar/DayView.tsx` | 4.1 |
| 4.1c | **Outline ⇄ Day** toggle on the journal page + the **Notes** band (the untimed blocks) | `src/page/DayPageView.tsx`, seam in `Page.tsx` | 4.1 |
| 4.1d | **Week / Month** faces on the journal page, anchored at the page's own day: the panel's grid drawn from the one shared event pipeline (`src/calendar/graphEvents.ts`), period stepping, source chips, a "you are here" ring | `src/calendar/JournalCalendar.tsx` | 4.1 |
| 4.2 | Timeline view: horizontal, scrollable, pinch-zoom | `src/calendar/TimelineView.tsx` | P3 |
| 4.3 | Current-time indicator (red line) | extend `WeekView`, `DayView` | 4.1 |
| 4.4 | Recurrence expansion: parse repeater, virtual occurrences to horizon | `src/calendar/recurrence.ts` | P3 |
| 4.5 | Virtual occurrence rendering (dashed, ⟳, distinct opacity) | `src/calendar/VirtualItem.tsx` | 4.4 |
| 4.6 | Post occurrence → real block + backlink | `src/calendar/posting.ts` | 4.5, §10 |
| 4.7 | Filter chips (per-source toggle) | `src/calendar/FilterChips.tsx` | P3 |
| 4.8 | **Keyboard parity**: arrows move, `Shift`+arrows resize, `Enter` opens, `Cmd/Ctrl+D` duplicates, `Space` toggles DONE (§6.10) | extend views | 4.1, 4.2 |
| 4.9 | **Hover preview popover** (reuse the block-preview card; read-only) (§6.10) | `src/calendar/Preview.tsx` | 3.4 |
| 4.10 | `Alt`-drag to **duplicate**; recurring-drag choice (this / this + following / all) (§6.4) | extend `drag.ts`, `posting.ts` | 4.6 |
| 4.11 | Touch: long-press pick-up, follow-finger ghost, ≥44 pt resize handles, swipe period (§6.10) | extend views | 4.1, 4.2 |

**Exit criterion:** all four views; overlap handled; recurring items show as
virtual occurrences and posting creates concrete blocks (nothing double-counts);
**moving and resizing an item by mouse or keyboard rewrites only its time property
as one undoable edit; hovering previews the block; clicking opens it on its page.**

### Phase 5 — Geo and travel (~1.5 weeks)

| # | Task | New files | Depends |
|---|---|---|---|
| 5.1 | `#Location` vocabulary support (lat/lon/address/place_id/timezone) | uses P1 vocab | P1 |
| 5.2 | Leaflet integration: lazy load, static map in location blocks | `src/geo/MapPreview.tsx`, `src/geo/leaflet-loader.ts` | 0.4 |
| 5.3 | Google Maps link parser (paste handler) | `src/geo/maps-parser.ts` | 0.4 |
| 5.4 | `/location` slash command + calendar "add location" | extend slash cmds, quick-create | 5.3 |
| 5.5 | Transit blocks on the calendar (from→to, times) | extend calendar rendering | P3 |
| 5.6 | Multi-timezone display for reference-bearing blocks | extend collector, rendering | 5.1 |
| 5.7 | Privacy toggle for map previews | small Settings seam | 5.2 |

**Exit criterion:** location blocks show a map thumbnail; paste a Google Maps link →
a `#Location`; transit blocks appear on the calendar; a trip renders as a multi-day
span; map previews can be turned off.

### Phase 6 — Financial dashboards (~1 week)

| # | Task | New files | Depends |
|---|---|---|---|
| 6.1 | Dashboard template page (spending, portfolio, net worth) | in-app guide page | P2 |
| 6.2 | `pmt`, `ipmt`, `ppmt` functions | extend `finance.ts` | P2 |
| 6.3 | `#Loan` schema + amortization formulas | guide + schema | 6.2 |
| 6.4 | `#Holding` × `#Price` live portfolio | guide | P2 |
| 6.5 | Net-worth aggregation across `#Asset`/`#Loan` | query + aggregates | 6.3, 6.4 |
| 6.6 | Budget-vs-actual, tax report views | query + formulas | 2.8 |
| 6.7 | `#Budget` + `#Envelope` + `#Allocation` schemas; rollover | guide + schemas | 2.8 |
| 6.8 | `#Goal` schema + progress / on-track / gap formulas | guide | 6.7 |
| 6.9 | `#MutualFund` + `#FundHolding` + `#Nav`; live value/gain | guide | P2 |
| 6.10 | `#FixedDeposit` maturity + accrued interest + calendar reminders | guide | 6.2, P3 |
| 6.11 | `#SIP` schedule (§10 recurrence) + `#FundPurchase` posting | guide + `src/template/*` | P4 |
| 6.12 | `#PortfolioPlan` target-vs-actual rebalancing view | guide | 6.9 |

**Exit criterion:** a Financial Dashboard workspace shows spending-by-category,
portfolio value, and net worth; a budget table shows spent/remaining vs. limits; a
goals table shows progress and on-track; a portfolio table shows live value/gain —
all live from tagged blocks.

### Phase 6b — Utilities and consumption (~1 week)

| # | Task | New files | Depends |
|---|---|---|---|
| 6b.1 | `#Meter` + `#MeterReading` (consumption via `lookup` direction) | guide + schemas | 2.9 |
| 6b.2 | `#Tariff` (rate / slabs / tax_pct / surcharge / fees) + `slab_cost` | guide | 2.8 |
| 6b.3 | `#UtilityBill` multi-tagged `#Expense`; tax/fee columns; `total_check` drift flag | guide | 2.8 |
| 6b.4 | Electricity / gas / water worked examples + utilities dashboard | guide | 6b.1–6b.3 |
| 6b.5 | Consumption + cost-per-unit charts (ships with the chart view, Phase 7) | guide | P7 |
| 6b.6 | Tests: slab rating, drift flag, previous-reading consumption, missing-reading empty | tests | 6b.1–6b.3 |

**Exit criterion:** a utility bill computes energy + fixed + surcharge + tax + fees
with each component visible; the block also appears in the expense ledger; a
per-meter consumption chart shows kWh (or m³) per month.

### Phase 7 — Templates, inventory, chart (~2 weeks)

| # | Task | New files | Depends |
|---|---|---|---|
| 7.1 | Template copy engine (new IDs, tag transforms, subtype derivation) | `src/template/copy.ts` | §12 |
| 7.2 | "Start from template" UI + `/template` command | `src/template/ui.tsx` | 7.1 |
| 7.3 | `#Inventory` schema + warranty/insurance alerts | guide | P2 |
| 7.4 | Depreciation schedule generation for `#Asset` | `src/template/schedule.ts` | 7.1 |
| 7.5 | **Chart view**: uPlot adapter (line/bar/area/scatter), config parse, view switcher entry | `src/chart/ChartView.tsx`, `src/chart/adapter.ts`, `src/chart/loader.ts` | 0.4 |
| 7.6 | **Pie/donut** SVG renderer + `show:: percent` shares + legend + slice click-through | `src/chart/PieChart.tsx` | 7.5 |
| 7.7 | `pct(x, total)` formula; share as a table column | extend `finance.ts` | 2.5 |
| 7.8 | Chart config seeding from schema; "configure chart" fallback (incl. pie defaults) | extend `ChartView.tsx` | 7.5 |
| 7.9 | Annotations (max/latest/target) | extend `ChartView.tsx` | 7.5 |
| 7.10 | Tests: adapter mapping, aggregation, annotations, **pie shares sum to 100%**, empty/error | `src/chart/*.test.ts` | 7.5–7.9 |
| 7.11 | **Dashboard composition**: view switcher writes `tine.view::` in place; guide for dashboard pages and grid-of-dashboards (§3.2) | extend view switcher + guide | 7.5 |

**Exit criterion:** a workout template deep-copies to today's journal with correct
set subtypes; a squat-progress chart plots from `#Set` blocks; PR annotation marks
the max.

### Phase 7b — AI receipt and bill ingestion (~1–2 weeks)

**Depends on the notes agent** (`.plans/agent/`, whose write tools and approval
card are already in). This phase adds the vision extraction tool and the money draft.

| # | Task | New files | Depends |
|---|---|---|---|
| 7b.1 | Agent vision tool: extract merchant/date/items/tax/fees/total (and meter/consumption for bills) | `src-tauri/src/agent/*` (agent plan) | agent Slice 2+ |
| 7b.2 | Proposal → approval card showing extracted fields + the raw image | agent panel | 7b.1 |
| 7b.3 | Draft `#Expense` / `#UtilityBill #Expense` writer with a tax/fee breakdown | agent write tool | 7b.1, 6b.3 |
| 7b.4 | Merchant → category rules; low-confidence field highlighting | rules + UI | 7b.1 |
| 7b.5 | Tests: extraction fixtures, total recompute vs. printed total, no-write-on-reject | agent tests | 7b.1–7b.4 |

**Exit criterion:** dropping a receipt image yields a structured draft with a real
tax breakdown and the image attached; a low-confidence extraction is highlighted;
rejecting writes nothing; approving writes through the guarded path and the record
appears in the ledger, the utilities dashboard (for bills), and the tax report.

### Phase 8 — Hardening and polish (~1.5 weeks)

| # | Task | Depends |
|---|---|---|
| 8.1 | Mobile: calendar swipe nav, ≥44pt targets, full-width drawer | P4 |
| 8.2 | Performance: 500-item month, 2,000-row table, 500-node vocab, 10k-point chart | P4, P7 |
| 8.3 | i18n: all new strings through the catalog (localization contract) | P3–P7 |
| 8.4 | Accessibility: roles for grid/calendar/chart, keyboard-only paths | P3–P7 |
| 8.5 | Conflict/race: user typing while calendar writes; Syncthing edit; graph switch | P3+ |
| 8.6 | E2E on a graph copy: expense → table → dashboard; workout template → log → chart → PR | all |
| 8.7 | Docs: in-app guide pages, `.plans/` status updates, changelog | all |
| 8.8 | Rebase onto upstream master; re-run all guards (ratchet, i18n, CSP, size) | all |

**Exit criterion:** every domain works end-to-end on a copy; guards green; rebased
cleanly; the feature flags default off and load nothing when off.

### 15.1 Sequencing summary

```
Phase 0  spikes/ADRs ─┬─► Phase 1 vocab ──► Phase 2/2b formulas+units ─┬─► Phase 3 calendar ─► Phase 4 polish
                      │                                                 │
                      └─► (chunk spike) ───────────────────────────────┴─► Phase 5 geo → Phase 6/6b finance+utilities
                                                                         ─► Phase 7/7b templates+chart+OCR → Phase 8 hardening
```

Rough total: ~14–17 weeks of focused part-time work, matching the phasing in
`data-model.md` (model first, calendar last) with the additions of units &
conversions (2b), geo, financial planning + utilities (6/6b), and charts +
AI receipt ingestion (7/7b).

---

## 16. Open design decisions

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | Where calendar config lives | A: a settings block on a page; B: app `tine-settings.json`; C: session-only | **A** — durable, syncable, plain text |
| D2 | One vocabulary tree per page, or many? | A: one per page by convention | **A** — simplest; multiple trees are ambiguous |
| D3 | Recurrence horizon default | 1m / 3m / 6m / 1y | **3m**, per-series overridable |
| D4 | Expense/income sign convention | A: always positive + a `type::` field; B: signed amounts | **A** — avoids aggregate sign errors |
| D5 | Which blocks show on the calendar by default | minimal (tasks + `#Event`) vs. broad | **Conservative**: tasks + `#Event` + `#Trip` + `#Workout` + `#Transit`; `#Expense` off |
| D6 | Map tile privacy | enabled with a toggle vs. off by default | **Enabled** with a clear off switch |
| D7 | Double-entry — optional or required? | A: optional `from_account::`/`to_account::` refs; B: required | **A** — financial-grade when used, simple when not |
| D8 | Set-subtype tag maintenance | template derivation vs. manual | **Auto** on template copy; manual tagging still allowed |
| D9 | Lookup default date semantics | most-recent-≤ vs. exact | **Most-recent-≤**; exact via an option later |
| D10 | Display units | store SI and show metric / show imperial / per-dimension | **Per-dimension `tine.units.*`**, default metric; data never rewritten |
| D11 | User unit overrides | allow / warn / forbid | **Allow**, listed in Settings → Units so an override is never a surprise |
| D12 | Utility tax model | single `tax_pct` / multiple named taxes | **Named `tax_name` + `tax_pct`** (one primary line), multiple deferred; fixed + surcharge + fees are separate columns |
| D13 | Budget rollover default | on / off | **Off**; enable per-budget with `rollover:: true` |
| D14 | OCR auto-write | never / above a confidence threshold | **Never auto-write**; every ingestion is an approval card |
| D15 | Lab range not set | treat as normal / treat as unknown | **Unknown** (empty status), never a green "normal" |
| D16 | Pie slice labels | absolute value / percent | **Percent by default** for `pie`/`donut`; `tine.chart.show:: value` for absolute |
| D17 | Chart library split | one lib / uPlot + tiny SVG pie | **uPlot for cartesian, a ~2 KB built-in SVG pie/donut** — no second heavy dependency |
| D18 | Unified ledger | a maintained "ledger" table / a query over money tags | **A query** (union of money tags by `class`/`amount`/`at`); no table to maintain |
| D19 | Dragging a recurring occurrence | ask every time / default silently | **Ask**, defaulting to **"this occurrence only"** — never a silent series rewrite (§6.4) |
| D20 | Calendar snap / minimum event | free-form / 15 min | **15-min snap and 15-min minimum**, configurable via `tine.calendar.snap::` / `min_minutes::` |
| D21 | Drag storage form | always rewrite to one canonical shape / minimal edit | **Minimal edit** — touch only the time property the item already uses; never reformat unrelated properties (§6.4) |

---

## 17. File manifest and ratchet headroom

### New files (all ≤ 1500 production lines)

```
src/vocab/parser.ts            vocabulary tree parser
src/vocab/index.ts             id → display-path index
src/vocab/Picker.tsx           hierarchical autocomplete
src/vocab/*.test.ts            vocab tests

src/sheet/formula/functions/lookup.ts    lookup()
src/sheet/formula/functions/rollup.ts    sum/count/avg over children
src/sheet/formula/functions/rate.ts      rate() over #ExchangeRate
src/sheet/formula/functions/finance.ts   sln/pmt/ipmt/ppmt/pow/coalesce/round
src/sheet/formula/functions/units.ts     convert()/to_base()/to_unit()/dimension() glue

src/units/registry.ts          dimension registry (baked-in units, linear + affine)
src/units/convert.ts           conversion engine (within-dimension, currency, substance)
src/units/measure.ts           measure field type + cell render/editor
src/units/custom.ts            user #Unit overrides + substance-specific #Test factors
src/units/*.test.ts            unit + conversion tests (every dimension)

src/components/CalendarPane.tsx   calendar panel shell
src/calendar/MonthView.tsx        month grid
src/calendar/WeekView.tsx         week timeline
src/calendar/DayView.tsx          day timeline
src/calendar/TimelineView.tsx     horizontal timeline
src/calendar/CalendarItem.tsx     calendar item
src/calendar/VirtualItem.tsx      virtual (recurring) item
src/calendar/QuickCreate.tsx      quick-create popover
src/calendar/FilterChips.tsx      source toggles
src/calendar/Settings.tsx         panel settings
src/calendar/collector.ts         data-source collector
src/calendar/worker.ts            worker host
src/calendar/recurrence.ts        recurrence expansion
src/calendar/posting.ts           occurrence posting
src/calendar/drag.ts              drag/resize interaction (move, snap, minimal edit)
src/calendar/Preview.tsx          hover preview popover (reuses block-preview card)
src/calendar/calendar.css         calendar styles
src/calendar/*.test.ts            calendar tests

src/geo/MapPreview.tsx            Leaflet map preview
src/geo/leaflet-loader.ts         lazy Leaflet loader
src/geo/maps-parser.ts            Google Maps link parser
src/geo/*.test.ts                 geo tests

src/template/copy.ts             deep-copy with new IDs + tag transforms
src/template/ui.tsx             template UI (button, command)
src/template/schedule.ts        depreciation schedule generator
src/template/*.test.ts          template tests

src/chart/ChartView.tsx         chart view shell (line/bar/area/scatter)
src/chart/PieChart.tsx          pie/donut SVG renderer + share labels
src/chart/adapter.ts            query-result → chart/pie data mapping
src/chart/loader.ts             lazy uPlot loader
src/chart/*.test.ts             chart tests

tests/e2e/lifeos/*              end-to-end workflow tests
```

### Touched existing files (ratchet-aware seams)

| File | Change | Approx lines | Headroom (from the agent plan) |
|---|---|---|---|
| `src/components/RightSidebar.tsx` | add a Calendar sidebar entry | ~3 | 912 |
| `src/ui.ts` | extend `SidebarItem`/`SettingsTabId` unions | ~1 inline | 8 (extend the union line only) |
| `src/sheet/config.ts` | parse `tine.chart.*` / `tine.calendar.*` keys | ~20 | verify headroom in Phase 0 |
| `src/sheet/formula/eval.ts` | register new functions | ~20 | verify; prefer a new dispatch module |
| `src/sheet/formula/types.ts` | add `duration`, `ref` | ~10 | verify |
| `src/sheet/cells/*` | `ref` cell renderer/editor hook | ~40 | prefer a new cell module |
| `src/App.tsx` | calendar/chart mount seam | ~5 | 132 |

**Rule:** all feature code lives in new files. Touches to ratcheted files are
registration/mounting seams of a few lines each. Run the size-ratchet guard
(`src/ogEnforcement.test.ts`, `scripts/lib/og-enforcement.mjs`) after every phase.

---

## 18. Tests and verification

### Per-phase

- **Phase 1:** pure-TS parser/index/picker tests; ref-cell render tests with vocab
  paths; rename-survival and missing-id tests; and the **open-world stray-column**
  test (§2.5) — a property no schema names is stored, shown, and round-trips byte-exact.
- **Phase 2:** evaluator tests per function; boundary tests; error-as-value tests;
  cross-block cycle tests; decimal-rounding tests.
- **Phase 3–4:** calendar render tests (virtualised DOM); date-boundary tests (DST
  transitions, month ends, leap day); drag-interaction tests; recurrence-expansion
  tests; posting idempotency tests.
- **Phase 5:** map-preview render tests; Google Maps URL parser tests with real
  URL shapes; timezone-display tests.
- **Phase 6:** formula integration tests (lookup × rollup × finance chained);
  dashboard snapshot tests.
- **Phase 7:** template copy tests (new IDs, tag transforms, subtype derivation);
  chart adapter tests (mapping, aggregation, annotation, empty/error).
- **Phase 8:** E2E on a graph copy — expense → table → dashboard; workout template
  → log → chart → PR; recurring post → calendar.

### Invariants (every phase)

- Every write goes through `commit_write` with the base-revision check.
- No new file-write path bypasses the guarded save (`AGENTS.md` rule).
- Undo works for every calendar/template/posting mutation.
- The graph stays Logseq-compatible (round-trip tested, md and org).
- New files ≤ 1500 lines; ratcheted files stay within baseline.
- No new CSP `connect-src` entries without explicit review (map tiles are the
  one exception, documented and user-toggleable).
- Lazy chunks: nothing loads when the calendar/chart flags are off.

---

## 19. Risks and non-goals

### Risks

| Risk | Mitigation |
|---|---|
| Lookups over a large graph are slow | memoise per (block, formula, revision); bound results; warn; reuse the query engine's caching |
| Recurrence expansion explodes | a bounded horizon (default 3m) + a per-series cap |
| Cross-block formula cycles | cycle detection at bind time across lookup edges; ⚠ value |
| Money float drift | exact-decimal arithmetic + explicit rounding |
| Ratchet scope creep | every feature in new files; seams ≤ a few lines; guard after each phase |
| Leaflet/uPlot bundle growth | lazy chunks, measured in Phase 0 |
| A village of tags becomes unmanageable | emergent schema + the picker; the model tolerates a zero-schema tag (plain table) |
| A record needs a field no schema anticipated | **open-world by design**: any property is stored and shown as a column; unbounded rows use `#Charge` children (§2.5, §2.6) — the model cannot refuse a property |
| A unit conversion silently lies (kg→LB rounding, mg/dL→mmol/L) | errors are values; substance factors are explicit (`#Test`); a missing factor **refuses**, never guesses (§9.10, §9.12) |
| A custom unit `symbol` collides with a built-in | the override is listed in Settings → Units and is per-graph (D11) |
| A utility bill's stored total disagrees with its parts | a `total_check` formula shows ⚠ on the row; nothing is silently corrected (§5.34) |
| OCR mis-reads a receipt and writes a wrong number | **never auto-write**; an approval card shows extracted fields beside the image; the total is recomputed; low confidence is highlighted (§8.10, D14) |
| A receipt image (with card digits) is sent to a model | the image goes to the configured vision provider only on an explicit user action; nothing is uploaded in the background; the raw image stays a local asset |
| A calendar drag/resize clobbers a concurrent external edit | the drop is base-revision-checked and fails `stale`, snapping the item back — never a silent overwrite (§6.4) |
| A drag edits the wrong property / reformats the block | the write is a **minimal edit** to the one time property the item uses (§6.4, D21); unrelated properties are byte-preserved |
| Multi-device conflicts | existing base-revision check + Concord 3-way review; nothing new |

### Non-goals

- **Not** a full double-entry accounting engine — double-entry is *available* via
  `from_account::` refs, not enforced. (A dedicated PTA integration could be a
  separate plan.)
- **Not** competing with Google Maps for routing/traffic; static previews + links.
- **Not** a charting/BI platform — line/bar/area/scatter/pie/donut, driven by a
  query; no pivot tables, no dashboard-designer canvas, no arbitrary chart scripting.
- **Not** a spreadsheet formula-compat layer — it is the existing typed DSL,
  extended with the functions the domains need.
- **Not** a cloud service — everything is local files; sync stays the existing
  git/Syncthing path.
- **Not** new file syntax — every feature rides on `tine.*` scalar properties and
  block properties that round-trip to plain Logseq markdown.

### 19.1 Relationship to other plans

- **`data-model.md`** — the parent model (Record/Class/Vocabulary/Derived/Series);
  this document elaborates and supersedes it.
- **`.plans/agent/`** — the built-in notes agent; it can create and edit these
  records through its write tools ("log today's workout", "add this receipt").
  Its `run_query` / `block.prop` verbs already address the same primitives.
- **`docs/future/online-exchange-rates.md`** — the deferred online-rate source;
  the manual `#ExchangeRate` records here are its offline foundation.
- **Mealie meal-planning integration** — a separate plan (`mealie-integration.md`).

---

*End of plan. This is a living document; update the phase statuses as work lands,
in the same style as `.plans/agent/06-phases.md`.*
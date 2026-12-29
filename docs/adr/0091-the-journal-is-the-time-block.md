# 0091. The journal is the time block — one home day, two faces, three presence modes

- **Status:** Proposed (personal fork; not aimed upstream)
- **Date:** 2026-12-23
- **Relates to:** [0088](0088-record-timestamp-decides-the-journal-home.md) (the move half),
  [0089](0089-date-values-are-references.md) (the projection half),
  [0085](0085-series-model-never-auto-creates.md) (recurrence as linked instances),
  [0090](0090-engine-time-persists-outside-the-markdown.md) (the created day),
  [0083](0083-chart-and-calendar-are-view-values.md) (the calendar is a view),
  [0007](0007-data-safety-invariants.md) and
  [0012](0012-save-watch-edit-coherency-protocol.md) (the one guarded save).

## Context

Two wants drove this decision, and one question that sounded like a contradiction.

1. **The calendar should be an editing surface, not just a viewer.** Clicking an empty time
   slot should start a block; editing a block's time should move the slot. This is the
   interaction that makes a journal feel native.
2. **The day needs an untimed home too.** Not everything in a journal happens at a clock
   time — a thought, a quote, "note for later" — yet it still belongs to the day. It needs
   a *notes* place that is date-bearing but has no time.
3. **The question:** a task has a *created/recorded* day and may have a *due* day. Should it
   be **two blocks**, one per day?

ADR 0088 answered "where does a record live" by *moving* the one block to its timestamp's
day, and ADR 0089 answered "how does it also show up on another day" with a *reference*.
This ADR names the model those two halves are part of, answers the "two blocks" question,
and extends the whole thing to the calendar-as-editor and the notes section.

## Decision

**A block's place in time is one fact — its *home day* — and the journal day page is the one
time container that holds it. Everywhere else a block appears is a projection, never a
second block.**

### The journal day page has four faces, one block list

- **Outline** — the ordinary markdown list. This is the file and the source of truth.
- **Day view** — the day's items laid out on the day's clock: the page's OWN blocks **and**
  the graph's projections onto that day (a due ⚑, a span crossing it, a record dated today
  but homed elsewhere — ADR 0088/0089), read through the same pipeline the Week/Month faces
  and the sidebar panel use, so a day cannot disagree with the week it sits in. A projection;
  editing here writes the ordinary properties through the one guarded save. This is the
  *editing* face: a click on an empty slot starts a block, a click on a chip the page HOLDS
  edits that block (its editor is the list below the grid), a chip projected from elsewhere
  opens its block instead, and that list sits below the grid. A block the page holds whose
  date names another day is drawn untimed (the Notes band) rather than dropped: membership
  follows where the block IS, so the face and the Outline cannot disagree about it.
- **Week view** / **Month view** — the graph's whole calendar on the page, **anchored at
  the page's own day**, read through the same pipeline the sidebar panel uses so the two
  cannot disagree. These are *overview* faces: their chips live on other days, so a chip
  opens its block rather than editing it, and an empty slot quick-creates.

### One axis splits the day: does the block carry a clock time?

The whole two-zone layout is a single bit on each block — `at::` with a time, or without one:

| Block | `at::` | Zone |
|---|---|---|
| Physio appointment | `at:: 2026-12-23 14:30` | **timed** — sits on the hour grid at 14:30 |
| "Call the garage" | `at:: 2026-12-23` (no time), or merely homed on today | **untimed** — sits in the **Notes** band |

The calendar engine already draws this split (`src/calendar/collector.ts`: `timedLanes` for
the hour grid, `bandEvents` for the all-day band, `allDay = start.time === null`), and the
cross-band gesture (timed ↔ all-day) already exists (§6.4). The Notes section is not a new
concept; it is the untimed zone of the same list. The **Outline** *is* that band.

### Three presence modes — the answer to "two blocks?"

A block relates to a day in exactly one of three ways:

| Mode | Meaning | Physical | Example |
|---|---|---|---|
| **Home** | The block's own journal day | one page — the block lives there | the task on its created day; an expense on its `at::` day |
| **Projection** | It *appears* on another day | none (reference / ⚑ / calendar) | a task's due date on the due day; a span drawn across days |
| **Instance** | A *new* block records a new fact | a real second block, linked back | a posted recurring occurrence (`tine.series::`); a completion log |

**So a due date is never a second block — it is a projection.** Two blocks are correct only
in **Instance** mode, where the second block is a *new fact*, not a mirror. This is why
ADR 0085's posted occurrences are two blocks (series + occurrence) while a task's due day is
not: a plan is projected, a fact is instantiated, and the model never keeps two copies of
one truth.

### Three orthogonal, domain-blind questions

"Created / recurring / long-running" are not three kinds of block; they are three questions
any block can answer, by its *fields*, never by its *tag*:

| Question | Data | Result |
|---|---|---|
| **When is it?** | created / `at` / `start` / `date` | the **home** day |
| **Does it repeat?** | `SCHEDULED: … +…` repeater (ADR 0085) | a **Series** → linked **instances** |
| **Does it span?** | `start` + `end` / `to` | **projections** across the days |

The same three answer every domain — no domain is special-cased (§1.3, §5):

| Block | Home (When) | Repeats? | Spans? | Nuance |
|---|---|---|---|---|
| `#Expense` | created / `at` (when spent) | ✅ bill, rent, subscription | ✗ — a payment is a **point** | the bill it pays is a document |
| `#Workout` | created / `at` (when trained) | ✅ a schedule | ✗ — `duration` is minutes, not days | `#Set` children stay nested |
| `#Lab` (blood test) | created / `at` (when drawn) | ✅ follow-up | ✗ | `#Marker` children stay nested |
| `#Event` | created / `start` (when it is) | ✅ weekly meeting | ✅ conference / festival | the canonical span |
| `#Task` | **created** | ✅ | ✅ multi-week project | the due date is a **projection** |
| `#UtilityBill` | created / `issued` | ✅ subscription | period ≠ span (below) | |

### Placement rules

1. **Default home = the journal day the block is written on** (its created day, ADR 0090).
2. **A fact-time moves the block**: a block carrying `at` / `start` / `date` (a whole ISO
   date/time) is homed on that day — ADR 0088's rule, generalized from a class-typed `at`.
3. **Plan-times never move anything**: `scheduled` / `deadline` render as projections — a ⚑
   on the deadline day, an entry on the due day (ADR 0089). A task with a due date sits on
   its created day; the due date *shows up* on its own day without a second block — on that
   day's Day view and on the Week/Month faces alike.
4. **A block becomes two blocks only in Instance mode** — a posted occurrence, a logged
   completion — and then the two are linked (`tine.series::`), never duplicated.
5. **A span does not police a period.** A trip/conference spans (`start`→`end`): home on its
   start day, projected across the days. A **bill's period is not a span** — the document
   homes on `issued`/created, its `due` is a projection, and the *payment* is a point. So
   "long-running" for an expense means *recurring* (a Series), never 30 plastered days.

### The calendar is an editing surface

The Day view edits in place, with the sheet's established split between "open" and "edit"
(the documented click-before-dblclick trap, ADR 0087/0088):

- **Click an empty slot** → create a block on that day at that time (through
  `appendToJournalDay`, the one capture writer) and focus its inline editor there.
- **Click an existing chip** → edit it inline; **navigate** (its page, a tab, the sidebar)
  moves to an explicit affordance on the selected chip, keeping the keyboard path intact.
- **Editing the time** (popup or sidebar) is one minimal `at::` write: a new *hour* re-slots
  within the day; a new *day* re-homes the block (ADR 0088). No new write path.
- **Adding / removing a time** crosses the timed ↔ Notes boundary (§6.4's gesture).
- **A due mark is not an editor.** The mark a day shows because the block is DUE there carries
  the deadline, not the block's plan: a bar at the deadline's own time, or an untimed mark in
  the Notes band. It opens its block like any other projection and is **never grabbed** — a
  drag there would rewrite the wrong date. The deadline is edited on the block itself.

## Consequences

- **One truth, many faces.** The block lives once; the tag/domain table, the calendar, the
  day's references and the Day view are all projections of it. Nothing can drift, because
  nothing is copied.
- **The journal becomes a time axis.** "The journal is the time block" is literal: a day
  page is both a markdown record and a schedule, from one list.
- **No new syntax, no new write path.** The whole model rides on `at`/`start`/`end`/`date`,
  OG's `SCHEDULED:`/`DEADLINE:`, and the existing reference index — it round-trips to plain
  Logseq markdown and still saves through the one guarded transaction.
- **Costs we accept.** Click semantics differ by face and are documented rather than uniform:
  the **Day** face edits (a chip click edits a block the page holds, a modifier navigates, and
  the editor is the block list below the grid), while a chip the page does NOT hold — and
  every **Week/Month** chip — opens its block, because it lives on another day. **Landing is
  part of that**: the jump names the day's own page, its **Day** face and the block to reveal
  (one `openJournalDay`, the same call the SCHEDULED/DEADLINE chips make), because the face is
  session state that outlives the page it was set on — a jump that only changed the page would
  redraw the grid it was clicked from and show nothing of the block. A day number in a
  Week/Month face lands on that day the same way, with nothing to reveal. A created-day
  home depends on ADR 0090's `created_at` (until then
  the fallback is "the page it was typed into"); and intermediate days of a span are drawn
  on the calendar but are not yet individually backlinked (a Phase-4 indexing item, the same
  family as recurrence expansion).
- **Supersedes the plan's §2.4** ("inventory/loan blocks may live on a domain page"): with
  this ADR the day is the single physical home for every timed block, and a domain page is
  purely a view.


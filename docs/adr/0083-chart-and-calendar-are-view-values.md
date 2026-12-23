# 0083. Chart and calendar are new `tine.view::` values and new lazy panels — not new block types

- **Status:** Proposed (personal fork; not aimed upstream)
- **Date:** 2026-12-14
- **Relates to:** [0023](0023-sheets-render-substrate.md) (sheets render substrate),
  [0026](0026-sheets-field-schema.md), [0030](0030-query-view-unification.md) (query
  owns membership, `tine.view::` owns presentation), [0082](0082-vocabulary-references.md).

## Context

The shipped Sheets substrate has three presentation views — `table`, `grid`, `board`
(ADR 0030) — all faces of one result set, switched by writing a single `tine.view::`
property. The LifeOS model needs two more faces of that same result set: a **chart**
(line/bar/area/scatter/pie/donut) and a **calendar** (month/week/day/timeline).

The tempting alternative is a new **block type**: a "chart block", a "calendar
block", a "dashboard block" — a distinct persisted kind the renderer dispatches on.
That path costs a new persisted format, a new parser case, a new round-trip surface,
and it contradicts the one-model thesis where a *view* is a property, not a kind.

Two sub-questions ride along:

- **Dashboards.** Is a dashboard a new block type? The plan answers no: a dashboard is
  just a page (or block) whose children are view blocks, so "convert anything into a
  dashboard" is one property write.
- **Mounting.** Where does the calendar live? A third `SidebarItem` member would touch
  `src/ui.ts`, which is already **over** the 1500-line ratchet (1525 now, baseline
  1533, i.e. ≤8 lines of slack) — a wide seam for little gain.

## Decision

We will extend the **view set**, not the block set.

- `tine.view::` gains the values `chart` and `calendar`, parsed in the existing
  config family (`src/sheet/config.ts`, beside `tine.col-widths`/`tine.col-aggregates`,
  ADR 0026). No new persisted block kind and no new format. Membership stays the
  query's (ADR 0030); presentation stays `tine.view::` + `tine.chart.*` /
  `tine.calendar.*` scalars, which round-trip as ordinary property lines (OG shows
  them unchanged).
- **A dashboard is a page of view blocks** — no dashboard type, no dashboard store.
- Rendering lives in **new files** (`src/chart/`, `src/calendar/`) so the size ratchet
  is respected by construction: cartesian charts use **uPlot** and pie/donut use a
  small **built-in SVG** renderer, both loaded only when a chart block first renders.
- The calendar is a **separately mounted, lazily-imported right-sidebar panel**,
  modelled on `src/components/AgentPanel.tsx` — not a third `SidebarItem` member.
- **Honesty over guessing:** if a chart's x/y cannot be mapped, it renders a visible
  "configure chart" panel rather than a guessed plot.

## Consequences

- **One property write converts anything.** A table that is really a time series, or a
  chart that should be a kanban, are each a single `tine.view::` write; the data never
  moves.
- **Charts compose for free** with the rest of the model: they read derived columns and
  future `lookup`/rollup results (ADR 0084), so portfolio value and workout volume plot
  with no new plumbing — the chart adapter maps the *same* query result that feeds the
  table beside it.
- **Zero startup cost** when unused (lazy chunks), and the `ui.ts` budget is respected
  by mounting from `App.tsx` (99 lines of headroom) with one `RightSidebar.tsx` action.
- **Costs we accept:** a new lazy chunk and (for the calendar/collector) a Web Worker;
  a second charting approach (uPlot + a hand-written pie) rather than one library; and
  the discipline that all feature code lives in new files while existing files take only
  a few lines of registration.
- Commits the fork to `tine.chart.*` / `tine.calendar.*` as the presentation surface,
  and to uPlot/second-renderer as the drawing layer.

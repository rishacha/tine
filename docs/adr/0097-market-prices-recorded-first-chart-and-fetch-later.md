# 0097. Market prices are recorded first; the chart and the fetch are separate, later decisions

- **Status:** Proposed (personal fork; not aimed upstream)
- **Date:** 2026-12-28
- **Relates to:** [0083](0083-chart-and-calendar-are-view-values.md) (chart is a `tine.view::` value), [0087](0087-tag-pages-own-their-colour-and-schema.md) (the tag page owns the schema), [0088](0088-record-timestamp-decides-the-journal-home.md) (the day is the record's home), [0091](0091-the-journal-is-the-time-block.md) (the journal is the time axis), [0041](0041-plugin-platform.md) (the plugin capability boundary), [0052](0052-ios-plugin-platform-apple-4-7-2.md) (why no guest gets a socket)

## Context

Tracking an instrument's price over time is the canonical time series: one number per
instrument per day, and a line through them. Three separate things are needed for it,
and they are at very different stages of readiness:

- **The record.** Nothing needs to be invented. A day's observation is a block on that
  day's journal page, tagged with a class that declares `ticker` and `price`: the journal
  page name *is* the date (0088/0091), the tag page declares the shape (0087), and the
  tag page's own table already lists every observation ever recorded. The daily gesture
  is typing (or pasting) a number, and the outline round-trips to plain Logseq markdown.
- **The graph.** ADR 0083 has already decided it: a chart is a `tine.view:: chart` value
  over the *same query result* a table reads, with `tine.chart.*` scalars for the axes,
  uPlot for cartesian plots and a built-in SVG renderer for pie/donut. That ADR names
  portfolio value and workout volume as its motivating cases. It is **decided and not
  built** — the one missing piece between the records and a real time graph.
- **The fetch.** There is no way for the app to obtain a price. The plugin platform
  (0041) grants seven capabilities — `commands.register`, `slash-commands.register`,
  `block-decorations.register`, `graph.read.visible`, `graph.write.block`,
  `settings.read`, `settings.write` — and deliberately **no network grant of any kind**
  (`src/plugins/manifest.ts` carries the standing instruction: every capability must be a
  semantic verb the host performs, because a guest that reaches a socket forfeits plugins
  on iOS permanently, 0052). A community plugin therefore cannot call a price API today,
  on any platform, by design rather than by omission.

The temptation is to treat these as one feature and build a "portfolio tracker". That
would (a) mint a new persisted kind where the model says a *view* is a property, (b) put a
network client where the platform's one hard boundary lives, and (c) ship a chart that has
no data until a fetch exists, or a fetch whose output has nowhere to be seen.

## Decision

**Split the three, and let the records land first.**

- **A market observation is an ordinary tagged block on the day it belongs to.** One tag
  page (`#price-point`) declares `ticker=text;price=number`; one block per instrument per
  day is written onto that day's journal page. No new persisted kind, no companion file,
  no engine fact: the day's page name is the date, exactly as for every other record
  (0088/0091). Several observations in one day are allowed (an intraday sample is just
  another block); nothing infers a "close" and nothing rewrites an earlier block.
- **The series is read, never stored.** A per-instrument view is a query over the tag
  (ADR 0030's engine) — `date` and `price` are the two columns, and aggregates
  (`max`, `min`, `average`) and derived columns (`change`, `return`) are formulas over the
  same rows. There is no series object and no cached history to invalidate.
- **The chart is ADR 0083's, not this ADR's.** When `tine.view:: chart` ships, a price
  view becomes a line graph by writing one property; this ADR adds no charting surface of
  its own and commits to no plotting library.
- **The fetch is a future capability with a host-side verb, not a guest-side socket.** A
  price-fetching plugin may be built only on a new capability whose *host* performs the
  request on the guest's behalf (domain allowlist, timeout, rate limit, no raw socket, no
  native handle), added to `PLUGIN_CAPABILITIES` with the review 0052 requires. Until
  then prices are typed, pasted, or written into the graph by a tool outside Tine.

## Consequences

- **Everything except the two deferred halves works today**, with no code: the records,
  the day-home, the tag table, the per-instrument query, the aggregates and the formulas.
  A user who wants the data more than the picture gets the data now.
- **The model does not change when the deferred halves arrive.** The chart reads the rows
  the table already reads (0083); a fetch writes the same blocks a person writes. Neither
  one needs a migration, a new kind, or a second source of truth — which is the whole
  reason to record first and draw later.
- **Honest gaps, stated so they are not discovered as bugs.** No chart until 0083 is
  built; no automatic price until a network capability exists. **A child rollup works
  today** — `sum(children, reps * weight)` on a parent totals what its own children
  record (ADR 0084's §8.4, live in the sheet) — but a *cross-record* read does not:
  `lookup("Price", "ticker", ticker, "price")` and `rate(from, to)` are implemented in
  the evaluator and **not wired into the live sheet** (no lookup source is handed in, so
  a live cell answers "not available here" rather than silently zero), which is why a
  position's `shares`/`avg-cost` are maintained by hand between trades. No XIRR either:
  the finance functions are `coalesce`, `pow`, `round`, `sln`, so a growth rate is
  `pow(end / start, 1 / years) - 1` and a write-off is `sln(cost, salvage, life)`, but
  the iterative solve that XIRR needs is not there.
- **Costs we accept:** a daily typing habit until a fetch exists; intraday granularity
  limited to whatever a person writes; and the discipline that a price record is the
  *person's* data — a fetched value that disagrees with a typed one is a second
  observation, never an edit over it.
- **Follow-ons, in order:** (1) ADR 0083's `tine.view:: chart`; (2) a `network.fetch`-style
  host verb plus its ADR and the 0052 review, then a sample quote plugin; (3) ADR 0084's
  `lookup`/rollup, which is what turns a transaction log into a position without a person
  doing arithmetic.

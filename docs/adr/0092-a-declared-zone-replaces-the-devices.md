# 0092. A declared timezone replaces the device's, and a record may name its own

- **Status:** Proposed
- **Date:** 2026-12-26

## Context

Tine keeps every date as plain wall-clock text — `at:: 2026-12-25 09:30`, `SCHEDULED:`,
`to::` — with no zone on it. That is Logseq's format, and putting an instant there would
fork the file contract. One clock decides which day it is for the whole app: `appNow()` in
`journal.ts`, whose skew already exists to agree with the backend's zone rules (GH #607).

Two real needs pull against that single clock:

- A graph whose day boundary is not the device's — a traveller, or the same graph opened on
  a machine in another zone.
- One planned time that happens in another zone: a flight leaving Berlin at `09:30` and
  landing in New York at `12:45` local, nine and a quarter hours later.

Zones cannot be computed from arithmetic: daylight saving is a platform table, and Tine
ships no zone data. The alternatives were to store UTC instants (forks the format, loses OG
round-trip and human editing), to freeze a per-record offset at write time (wrong across
the next DST boundary — the offset today is not the offset on the eventual day), or to ship
tzdata (a data dependency, duplicated in Rust and wasm).

## Decision

We will treat a zone as a **declaration beside the wall clock**, never a replacement for it.

- The **graph's zone** is `tine.calendar.tz:: <IANA name>` on a `tine.calendar::` settings
  page (ADR 0083). A name the platform can resolve **replaces the device's offset inside
  the one authority** (`appNow()`), so journal membership, a new block's `at::` stamp, the
  calendar grid and hour lines, and every relative query follow it — with no change to any
  file.
- A **record's zone** is `tz::`, with `end-tz::` for its end, beside its own
  `at::`/`end::`/`SCHEDULED:` text. The text is never rewritten: the name says which zone
  to *read it in*.
- Every answer comes from the platform's `Intl` (`zoneWallClock`, `instantOfWallInZone`,
  `zoneLabel` in `src/appZone.ts`), so daylight saving is the platform's answer and Tine
  ships no zone tables. A zone the platform cannot resolve is **refused, not guessed**: the
  device's zone stands and the record is read exactly as written.
- The **app's own frame places** an item — the day grid, the bar's hour, its conflicts —
  while a zoned record additionally prints the clocks it names and how long it really lasts
  (`09:30 CET → 12:45 EST · 9h15m`). Both readings are shown together and never blur.

## Consequences

- A zoned record's **day follows the instant, not the text**: `at:: 2026-12-25 08:00` with
  `tz:: Australia/Sydney` is placed on the 24th in Berlin while still saying the 25th. That
  is honest, and it is the surprising part contributors must not "fix" by trusting the text.
- Nothing is rewritten and nothing is required: the graph stays OG-readable, and a record
  with no zone behaves exactly as it did before.
- The stored value is a real IANA name, so a graph keeps working when the platform's tzdata
  updates; the *label* (`CET`, `GMT+5:30`, `IST`) is what the platform calls that zone at
  that instant, and may change across a DST boundary.
- Costs we accept: one day has two readings (the app frame's and the record's) — kept
  visible side by side rather than merged; and an unresolvable name degrades to the device's
  zone instead of raising an error.
- Follow-on work, deliberately not in this decision: the graph zone is declared in the graph
  (`tine.calendar.tz::`), not yet in `config.edn` — a `:tine/timezone` key would need the
  config.edn reader/writer that carries `:start-of-week` and friends, and is not wired today.

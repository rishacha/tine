# 0090. Engine time is a fact, not a property — it persists beside the markdown

- **Status:** Proposed (personal fork; not aimed upstream)
- **Date:** 2026-12-16
- **Relates to:** [0007](0007-data-safety-invariants.md) (the guarded save path),
  [0070](0070-og-launch-checkpoint.md) (the checkpoint is a disposable cache),
  [0089](0089-date-values-are-references.md) (a date *value* names a day).

## Context

Time should be a **first-class axis** in Tine: every block has a creation instant and
a last-modified instant, both engine-owned and neither editable — like `id`, which the
properties panel already hides (ADR 0087). That is what makes every day page, per-class
timeline and range query fall out of one fact rather than a per-domain convention.

Three facts about today's storage decide where those instants may live:

1. **Tine never writes a block's creation time.** The only `crates/tine-store` mention of
   `created-at` is the comment *"OG writes `created-at` / `last-modified-at`"*
   (`query/eval.rs:1107`); the query engine **reads** the property when an OG-authored
   file carries it, but nothing in Tine authors it. Tine tracks a *page's* last-modified
   time (the file mtime, surfaced by `page_modified` as Unix seconds), but no
   **per-block** instant exists at all — so a block's own time facts are invisible, and
   two blocks written a minute apart in one page are indistinguishable.
2. **The launch checkpoint is not committed and not durable.** It is an app-data file
   (`~/Library/Application Support/page.tine.Tine/launch-checkpoints/<stem>.bin`,
   `src-tauri/src/graph.rs:241`), written on an idle cadence, and its own header says a
   checkpoint "damaged, of another format, parser, root or config … is never refused,
   repaired or migrated" — a cold launch (a clone, a cleared app-data dir) **rebuilds
   the whole store from the markdown files** (ADR 0070). A fact kept only in the
   projection therefore dies the first time the graph is opened on another machine.
3. **The graph directory is a git repository that Tine itself autocommits**
   (`src-tauri/src/git_settings.rs`, ADR 0078). Anything that must survive a clone has
   to be a file **inside the graph**, written through the guarded save path (temp +
   fsync + rename, base-revision check; ADR 0007).

So two things are in tension: the markdown must stay the pure, Logseq-readable content
the user authors — an opaque `created-at:: 1734300000000` line on every block is
clutter that also drifts if the graph is edited in Logseq — yet the instants must be
durable across a cold launch and a `git clone`.

## Decision

**Engine-owned time persists in a per-page companion metadata file inside the graph,
never in the markdown and never only in the checkpoint.**

- **The facts.** Every block carries `created_at_ms` (set once, at creation) and
  `modified_at_ms` (set on every write that changes the block). Both are engine-owned,
  immutable to the user, and exposed to the UI **read-only** — the properties panel
  shows them as non-editable badges, exactly as it hides `id` today.
- **The home.** One companion file per page, keyed by block UUID, written through the
  same guarded path as the page it belongs to (temp + fsync + rename, base-revision
  check). It travels with the markdown in the graph, so `git clone` carries the instants
  and a cold launch can rebuild them. A page with no engine metadata has no companion
  file.
- **The cache.** `ProjectionExtra` gains the two fields, populated from the companion
  file at cold launch (or from the checkpoint at warm launch). The checkpoint stays a
  **cache** — losing it must never lose a fact, which is why the companion file, not the
  checkpoint, is the source of truth.
- **The query path is unchanged.** `eval_timestamp` reads the instant from the
  projection field instead of scanning block properties. `(between created-at -7d now)`
  keeps its spelling, its half-open range and its `now`/offset grammar; only the source
  moves.
- **`id` stays in the markdown.** It is the interop identity Logseq reads, one line per
  block; the same argument does not apply to a timestamp.

## Consequences

- **Time becomes a real axis without new syntax.** The day a block was created or last
  changed is now a fact every query, sort and backlink can use — the foundation the
  calendar, per-class timelines and "recently changed" views all stand on.
- **The markdown stays clean and Logseq-compatible.** A block file carries only authored
  text and the author's properties; the companion is a sibling the Logseq reader ignores.
- **Costs we accept.** A page grows a second file that must be renamed with it and
  dropped with it; an edit now writes two files (the guarded page save plus the guarded
  companion save), so both must be atomic or neither committed; and a graph edited in
  *real* Logseq on another machine cannot carry the instants back, so a block created
  there has no `created_at_ms` until Tine first writes it (absence is a fact about the
  block, not an error — the UI shows "—").
- **Follow-on work.** The store's cold-launch builder must read the companion beside
  each page; the write path must set `created_at_ms` on creation and bump
  `modified_at_ms` on edit; and existing `created-at::` properties in OG-authored files
  migrate to the companion on first save, so one block never has two answers.
- **Open decisions.** One file per page versus one per graph (per-page limits autocommit
  churn to the edited page, at the cost of many small files); the companion's on-disk
  name and format; and whether a block's instants are surfaced anywhere beyond the
  properties panel.

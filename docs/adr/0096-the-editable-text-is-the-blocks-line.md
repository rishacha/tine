# 0096. The editable text is the block's own line, not its facets — and an inline `#tag` converts by gesture

- **Status:** Proposed
- **Date:** 2026-12-28
- **Relates to:** [0004](0004-operate-on-the-logseq-format-og-parity.md) (OG format/parity —
  reading a file is unchanged), [0013](0013-block-identity-vs-rendered-instance.md)
  (the caret/focus cluster this touches), [0094](0094-a-panel-tag-is-a-property.md),
  [0095](0095-nothing-places-a-tag-in-the-text.md) (the inline spelling this completes)

## Context

Report: *"The raw editor shows `TODO  Hello #test` and `DEADLINE: <…>`. Only `Hello` is the text
that should be editable — TODO, the `#test` tag and the DEADLINE are all properties, right?"*

They are properties on every other surface: the block's panel lists the marker cycle, the
SCHEDULED/DEADLINE pickers and the tag chips, and the rendered line shows a checkbox, a date chip
and a tag chip. The textarea still shows the raw spelling. Why was measured against the kernel's
editor projection (`editor_text`, twin 13), not guessed:

- The projection hides **whole metadata lines** — accepted `key::` rows (per policy) and the
  LOGBOOK drawer. Nothing else.
- A planning line (`SCHEDULED:`/`DEADLINE:`/`CLOSED:`) **is** a whole line, so it *could* be
  hidden. It is deliberately not: `docs/FEATURES.md` documents "you can type a planning line
  *anywhere* in a block while editing; on exit it's moved to its canonical position (after the
  first line, before properties — OG's layout)". Hiding it during editing breaks that flow —
  measured, not argued: typing `Hello` ⏎ `DEADLINE: <2026-12-26 Fri` keeps the line visible, and the
  closing `>` makes `visible` collapse to `Hello` mid-keystroke. The line the person is typing
  vanishes and the caret jumps. `ownProperties.test.ts` pins the same intent (`CLOSED:` stays in
  the buffer; only the drawer is hidden).
- The marker (`TODO `) and the priority (`[#A]`) are a **prefix of the first line**, and an inline
  `#tag` is a **span inside it**. A line-granular projection has no way to hide either, and the
  window's editor is a plain `<textarea>` over `visible`.

Hiding planning lines was implemented and measured before being dropped: the join reattached them
inside the property group, turning an Org `CLOSED: [2026-09-30 Wed 09:00]` into a
`:PROPERTIES:` row, and in Markdown moving the line below the body. A title-anchored reattachment
(`attach_planning`, matching the documented canonical position exactly) made all five probe cases
byte-lossless — but it could not fix the vanish-on-parse above, because that is a *caret/visibility*
problem, not a placement one.

## Decision

- **The editable text is the block's own line. Its facets stay in it, and their dedicated controls
  remain the way to edit them** (the marker cycle, the date pickers, the tag chips). No new
  projection class is added for them.
- **Marker hiding, planning-line hiding and inline-span hiding are ONE change, and they need a
  decorated editor.** `docs/BACKLOG.md`'s "Live-preview editor (CodeMirror 6)" is that change, and
  its own description is exactly what is required here: *"the marker shows as raw text while the
  caret is in/adjacent to it, and becomes a clickable chip once the caret leaves"*. Reveal-source-
  under-cursor is what keeps "type a planning line anywhere" working while the line is a chip at
  rest — a permanent hide cannot, which is why this is not a projection tweak. Until then the
  facets stay visible in the buffer and editable in the panel.
- **An inline `#tag` converts to the block's `tags::` property by an explicit gesture.**
  `moveInlineTagsToProperty` (`src/tagFields.ts`), offered as the block's context-menu item "Move
  inline tags into the block's property" and shown only when the block actually spells one. It cuts
  each inline occurrence and writes the property (ADR 0095's spelling), gives the tag's declared
  fields (ADR 0093), and does it all in ONE undo unit. This is the only gesture that rewrites a
  person's prose, so it runs from that person's own action alone — never on save, never on open —
  and ADR 0095's "reading an inline `#tag` is unchanged" stands: nothing is converted behind
  anyone's back.

## Consequences

- Nothing about the file format or the data model changes. `header.marker`, `planning[]` and
  `facets.tags` were already parsed facts with their own writers; only the editor's *view* is at
  issue, and that view stays as it is until the decorated editor lands.
- **The conversion is a gesture, not a normalization — measured, not assumed.** Both automatic
  routes were built and rejected:
  - *On opening a block.* `setBlockProperty` pushes its OWN undo entry
    (`document/edits/properties.ts:84`), so converting at editor mount adds an undo step for merely
    LOOKING at a block: `Block.tagApply.test.tsx`'s "is ONE undo step" then pops the conversion
    instead of the person's edit (`expected 'te' to be null`, got `tags:: te`). Opening a block must
    not be an edit.
  - *On every commit while editing.* The `#` picker legitimately types a transient inline tag into
    the buffer (`Plan #te` → the picker consumes it, ADR 0095), so a commit-time normalization would
    convert the trigger the picker is about to consume and break the gesture.
  So the explicit menu action is the shape this belongs in: it runs from the person's own action,
  it is one undo unit, and it never fires on a view or on a keystroke.
- The reporting block's text becomes `TODO  Hello` plus its (hidden) `tags:: test` after one menu
  click, instead of `TODO  Hello #test`. The marker and the planning line still show in the buffer
  — stated plainly rather than half-hidden.
- A future planning/marker hide must preserve the authoring flow, so its acceptance test is the
  keystroke sequence above (type the line, then complete the timestamp) — not a round-trip test
  alone. The `attach_planning` rule this analysis produced (planning reattaches immediately after
  the title, never inside the property group/drawer, with an Org `CLOSED:` never becoming a row) is
  the placement half of that work, and should be reused when it is picked up.
- `moveInlineTagsToProperty` covers Markdown only, because the inline spelling it cuts is
  Markdown's (`writeTagDelta` refuses other formats). An Org block keeps its inline tag.

## Amendment: the whole graph, once, on open (decided 2026-12-28)

The reporting graph is not one block: `~/Documents/tine/test` spells an inline `#tag` in 20+ blocks
across `journals/` and the `Features___*` pages (`- TODO  Hello #test`, `- TODO [#A] Draft the sheet
docs #sheets-demo`, …). A per-block gesture cannot clean a graph, so the decision above — *never on
save, never on open* — is **overridden for the graph-wide pass** by the person who owns the graph:

> converted for the whole graph, once, automatically.

This is the one place where a `#tag` is converted without a per-block action, and it must be built
the way the repository already builds a graph-wide content change, never as a new write path:

- **`crates/tine-graph-features/src/inline_tags.rs`**, mirroring `journals.rs`'s pair: a read-only
  `inline_tag_migrations(store) -> Vec<InlineTagMigration>` listing exactly what would change
  (`rel`, the inline spellings, the property value each block would get), and
  `migrate_inline_tags(store, confirmed)` applying **only** the confirmed proposals through the
  store's guarded save (temp file, fsync, rename, base-revision check) — the same shape as
  `migrate_journal_filenames`, so a file that changed under us is skipped with a reason, not
  clobbered.
- **`src-tauri/src/commands.rs` + `command_surface.rs`**: `list_inline_tag_migrations` /

## Amendment: the marker is a badge, the deadline is a property (asked 2026-12-28)

Two asks, both the SAME shape as the tag decision above — take something out of the editable text:

1. **The marker is not a prefix.** `TODO ` must not be typed text; it is a *badge* rendered in front
   of the block (the `TODO` chip the rendered view already draws), so the buffer a person types in
   holds the sentence alone.
2. **The deadline is a property.** `DEADLINE: <2026-12-26 Sat 21:31>` must not be a line of the
   sentence either; it belongs with the block's properties, where the panel and the sheet read it.

Both are `crates/tine-outline/src/editor_text.rs`, and NOT a `HidePolicy`: a policy names property
KEYS (`src/editor/properties.ts:211-214`, twin 13, "the kernel owns the key lists"), which is how the
`tags::` line hides today — but the marker is a *prefix* and a planning line is not a key, so neither
can be expressed as a policy at all. The split/join themselves are the kernel's
(`splitProps`/`joinProps`).

The projection is the easy half. The two measured hazards from the reverted attempts above are the
real work, and they are the acceptance tests:

- *The marker.* `set_text`'s join treats the editor text as authoritative, so a hidden marker comes
  back duplicated — `DOING DOING`. The join must split a leading marker off its input before it
  reattaches the block's own, and it must stay correct for the Org drawer case that lost `id::`.
- *The planning line.* Hiding it collapsed a line being typed (`Hello\nDEADLINE: <…Fri` →
  `visible="Hello"`), which is why `docs/FEATURES.md:438-440` — type a planning line anywhere, see it
  move to canonical position on exit — is the acceptance test, not a round-trip.

Also unbuilt, and required before either can ship: `wasm-pack` was never installed (a killed
`cargo install`), so `npm run build:wasm` cannot run and the frontend would keep testing a stale
kernel.

  `apply_inline_tag_migrations`, beside the journal pair they mirror.
- **`src/backendInterface.ts`, `backend.ts`, `mock.ts`, `mockJournalFiles.ts`**: the frontend
  surface, including the mock, so the UI can be driven in tests.
- **The trigger** is graph open, as asked — which is precisely what `journals.rs` refuses today
  ("graph open never calls this", master e6f9b6e1ceae). A graph-wide rewrite of a person's prose
  therefore ships with a pre-migration backup and a toast naming what changed, and it is idempotent
  (once no block spells an inline tag the pass finds nothing), so a crash mid-pass simply resumes.

Until that lands, the per-block action is the only conversion, and the pages a person actually opens
are the pages that get cleaned.


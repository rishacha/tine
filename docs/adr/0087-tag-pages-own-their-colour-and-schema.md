# 0087. A tag is a page *used as a tag*: the tag page owns its colour and its schema

- **Status:** Proposed (personal fork; not aimed upstream) — **amended in part by
  [0093](0093-a-tag-gives-its-record-its-fields.md)**: a field whose tag page declares a
  STARTING value (`tine.defaults::`) is written when the tag is added, and taken back when
  the tag goes. Everything else here stands — the union, first-tag-owns-a-key, and
  *offered* for every field with no starting value. **And in part by
  [0094](0094-a-panel-tag-is-a-property.md)**: the panel's tags editor writes the block's
  `tags::` property, not the block's text, and the tag universe also counts the pages that
  declare themselves tags.
- **Date:** 2026-12-15
- **Relates to:** [0004](0004-operate-on-the-logseq-format-og-parity.md) (OG
  format/parity), [0026](0026-sheets-field-schema.md) (the `tine.fields::`
  grammar), [0027](0027-sheets-tags-writeback.md) (the span-guided tag write),
  [0030](0030-query-view-unification.md) (one query engine),
  [0086](0086-ref-vocabulary-declared-on-the-view.md) (tri-state resolution,
  honest degradation). LifeOS `.plans/lifeos.md` §2.1–2.3, §11.3.

## Context

The LifeOS model rests on one sentence: *every tag is a table*. A page named like
the tag carries `tine.fields::` — the schema of the blocks tagged with it — and
the tag page renders them as a view. Three gaps made the tag UX drift from that
model:

1. **Nothing defines the tag universe.** The tags editor offered
   `allPageNames()` — every page, journals included. In Logseq a `#tag` *is* a
   page reference (`src/render/inline.tsx` renders `{ k: "tag" }` as a `PageRef`),
   but the converse is false: most pages are not tags. Offering every page made a
   tag look like an ordinary page and buried the real tags in noise.
2. **A tag has no presentation identity.** There was no way for a tag to look
   different from any other page link, and no place to *set* that: a colour could
   not be given to a tag at all.
3. **The tag's schema was inert.** `tine.fields::` on a tag page is read by the
   sheets substrate (ADR 0026) and by `.plans/lifeos-phase0-findings.md` §0.1
   (the tag-table path is a query over the tag), but the block's own property
   panel — where a person actually adds `amount::` to a block — knew nothing
   about the tags the block carries.

## Decision

**A tag is a page that some block *uses as a tag*.** That is the graph's own
answer, and it is already queryable: `(all-page-tags)` (`tine-core`
`Attr::UsedAsTag`, OG `rules.cljc:96-98`) answers the pages some page names in
`tags::`. The tags editor offers **tags**, never the page list.

**The tag page owns the tag's presentation.** A property on the page named like
the tag:

- `color:: <value>` — rendered wherever the tag appears. `<value>` is the same
  vocabulary the block colour property uses (`src/blockColors.ts`): a built-in
  name (`red`, `yellow`, …) or any CSS colour. One reader
  (`src/tagColors.ts:tagColor`) feeds the inline `#tag` (`PageRef`), the sheet
  chip and the tags editor, through the `--tine-tag-color` variable those
  surfaces already read (`src/styles/app.css`). No colour source exists besides
  the tag page.

**The tag page owns the tag's schema.** `tine.fields::` on the tag page is the
column set for blocks carrying that tag — the ADR 0026 grammar, unchanged. A
block carrying several class tags sees the **union** offered, grouped by tag and
deduplicated by key (multi-class tagging, LifeOS §2.3). Offered properties are
**never auto-written**: a schema describes what is there, it does not create
(ADR 0085's principle, LifeOS §2.5).

**Write-back is unchanged.** Adding or removing a tag still goes through the one
span-guided tag write (ADR 0027) and the guarded property write (ADR 0012). This
ADR adds a *reader* and a *presentation*, no write path.

## Consequences

- The tags editor's suggestions are the graph's tags: `(all-page-tags)` (declared,
  graph-wide) plus the inline `#tags` of the loaded feed pages and of the page
  being edited. **Known limit** (honest degradation, ADR 0086's rule): a tag first
  used on a page this session never loaded is not *suggested* until that page
  loads or some page declares it — typing a new tag always works, and the tag it
  writes is then a tag of the graph. A backend tag index (one cached pass over the
  block facets) is the follow-up that makes the suggestion set graph-wide; the
  frontend must not pretend to a completeness it does not have.
- A tag's colour appears only when its page is loaded: a tag whose page has no
  file renders in the default `--tag-color`, exactly as before. No invented
  colours, no false accusations.
- **The panel's tags editor is the inline editor's equal, not a smaller one** (report: it
  was not). The same suggestion source; a name the graph does not use yet gets the inline
  dropdown's own **Create `#name`** row; **Enter and Tab** take the highlighted row (Tab is
  an acceptance, never a silent close); **Escape** and **a press outside** leave
  (`dismissOnOutsidePointer`, GH #472's one owner — and `<body>`/`<html>` is never treated as
  the opener, or every press would count as inside and it could never close); and an accepted
  tag is written to the **block's `tags::` property**, never to panel state and never as
  `#tag` in the person's text (amended by [0094](0094-a-panel-tag-is-a-property.md): the panel's
  rows are all properties, and typing `#tag` inside the text stays the inline dropdown's path).
  The trigger that opens it is rendered on the block's line in BOTH branches, so the properties
  of the block you are typing in are reachable while you type — the inline dropdown's parity is
  the whole point.
- **A colour is not a class.** `color::` on the tag page never changes membership:
  a block is in a tag's table because it carries the tag, never because of a
  colour.
- The block's property panel shows its tags as the tag chips (click → the tags
  editor) and no longer as a raw `tags::` text row, so the one place a person
  meets their tags is the one place they look coloured.
- The per-block right-aligned tag strip (LifeOS §2 read of the Tana supertag UX)
  is **not** decided here: it changes every block's rendered text, which pinned
  presentation tests assert, so it needs its own deliberate contract update. The
  same holds for `@tag` mentions, which are new inline syntax and get their own
  ADR.

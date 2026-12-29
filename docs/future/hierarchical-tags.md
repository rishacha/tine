# Hierarchical tags — a plan (not yet a decision)

Date: 2026-12-29 · Scope: namespaced tags (`#trip/india`), read from this tree at commit
`7b1ce2f6c`. Status: **proposal**. Nothing here changes Tine's behaviour; the decision it asks
for is **ADR 0100** (see [Where this is decided](#where-this-is-decided)).

A hierarchy is what makes a tag a *place* rather than a label: `#trip/india/2026` says where a
record belongs as well as what it is. Tine already stores a slash in a name safely, already treats
a namespaced page as a tag, and already queries pages by namespace — so this is mostly a question
of **semantics**, not of substrate. This file is the plan for that, and the list of facts the plan
is allowed to assume.

---

## What already exists (start here, do not rebuild it)

- **A page name is namespaced, reversibly, in one shared codec.**
  `crates/tine-outline/src/page_filename.rs` (`encode_page_name`/`decode_page_name`) maps `/` ↔
  `___` in Logseq's own tri-lowbar format, percent-escapes `%`, control bytes, `< > : " \ | ? * #`,
  a leading or trailing dot and a trailing space, and escapes Windows' reserved device names. Two
  consequences to rely on: a slash in a name **cannot become a directory**, and a name **cannot
  escape `pages/`**. The *write* side stays flat by design — a page is one file, `pages/<stem>.md`,
  and there is **no namespace-from-directory** (`docs/BACKLOG.md`, "Sub-directory *write*
  semantics"), which this plan keeps.
- **`/` is already a tag character, and a namespaced page is already a tag.** The rename test at
  `crates/tine-store/src/model.rs` rewrites a namespace child's inline ref `[[Archive/Beta]]`, its
  bare tag `#Archive/Beta` (its comment: a slash is tag-safe, so `#[[Archive/Beta]]` collapses to
  the bare form, "matching Logseq"), and its property value `tags:: Archive, Archive/Beta`.
- **The `#` picker already keeps a namespace whole**: `src/editor/autocomplete.test.ts` —
  "shares bare-tag hard stops **without narrowing namespaces** or punctuation inside names"
  (`#team/foo.bar;baz` is one candidate).
- **Pages already have namespace reads.** `(namespace x)` means "the normalized page name starts
  with `x/`" (`src/editor/queryBuilder.ts`, `crates/tine-core/src/query/og.rs`), `{{namespace}}`
  renders a page's descendant tree, and `src/types.ts` already names a **"fileless namespace
  parent"** — a parent that exists as a name without a file of its own.
- **A tag is a page** (ADR 0087): its colour is `color::` on its page (`src/tagColors.ts`), the
  fields it gives a record are `tine.fields::` / `tine.defaults::` (`src/tagSchema.ts`, ADR 0093),
  its records are `(tag "x")` — an **exact** name match (`crates/tine-core/src/query/tql.rs`:
  `Rel::Tags` + `Attr::Name Eq`) — its page renders as a table (`src/tagPageTable.ts`), and the tag
  *universe* (what the picker suggests) is declared ∪ seen ∪ self-declared (`src/tagIndex.ts`),
  with the suggestion limit ADR 0087 already states.
- **Tags are properties, not prose** (ADR 0095/0096): the app writes `tags::`, and
  `src/tagFields.ts` (`inlineTagNames`, `moveInlineTagsToProperty`, `convertPageInlineTags`)
  converts a `#tag` an older build left in a sentence.
- **A rename already walks namespace children** (`src/document/graphRewrite.ts`: "it is the renamed
  page or a namespace child"), so the ref-rewriting half of a parent rename exists.

## What is actually missing

1. **No tree.** Nothing reads `a/b` as a child of `a`. A parent tag's page shows only the records
   tagged `a` exactly; `#a/b` is invisible to it.
2. **No roll-up.** `(tag "trip")` does not include `#trip/india`, so "everything about the trip" is
   not one query.
3. **No inheritance.** A child tag does not see its parent's declared fields, its defaults, or its
   colour — so a `trip/india` record looks like neither `india` nor `trip`.
4. **No creation path.** The picker can *type* `trip/india`, but nothing offers the children of
   `trip`, and nothing gives the parent a page.


---

## The decisions this plan asks for

- **D1 — An ancestor is IMPLIED, never written.** `#trip/india` is ONE tag; `trip` is read as
  containing it. A record is never tagged twice, `tags::` never grows an ancestor, and removing the
  child leaves the parent exactly as it was. *Rejected alternative:* writing `trip` beside
  `trip/india` on every write — it doubles every write, and it breaks ADR 0093's promise that
  removing a tag takes back exactly what it gave.
- **D2 — One page per tag; a namespace is a NAME.** No directory per level (the backlog's flat write
  rule), no slash in a path (the codec), and a parent tag page is created **lazily** — when someone
  asks for it (opens it, or creates a child under it), never as a side effect of a child existing.
- **D3 — A parent's records are its own plus its descendants'.** The tag page, the counts, the
  calendar's tag sources and a sheet's tag column all read the subtree — the roll-up `{{namespace}}`
  gives pages. The *records* of `trip` are "everything of `trip`, and of anything under it".
- **D4 — Saved queries keep their meaning; a new predicate reads the subtree.** `(tag "trip")` stays
  an **exact** match, because a query a person saved must not silently start returning more. The
  subtree is a second, explicit predicate — `(tag-namespace "trip")`, mirroring `(namespace x)` for
  pages (final spelling in ADR 0100) — and the tag page's own view uses it.
- **D5 — Inheritance is nearest-ancestor-wins, and the OWNER is named.** A field, its default and
  its colour come from the nearest tag in the chain that declares them; the panel, the tag page's
  rows and every chip keep naming the tag that DECLARES it (ADR 0093's rule, extended from "the
  first tag to declare a key" to "the first tag in the chain"). Nothing is copied into the child.
- **D6 — Display keeps one chip.** A namespaced tag renders as one chip with the parent part muted
  and the leaf emphasised (`trip` / **`india`**), where the muted part opens the parent's page. A
  tag page gets a crumb (`trip › india`) and a **children** list beside its records.
- **D7 — Creation is the picker's job.** Typing `#trip/` offers `trip`'s existing children and
  "Create `#trip/india`"; creating a child creates the parent's page if it has none, in ONE guarded
  write and ONE undo unit (the tag write already performs this kind of two-part edit,
  `src/tagFields.ts`).
- **D8 — Rename and move reuse the namespace rewrite.** Renaming `trip` rewrites `trip/india`'s refs
  and property values through the existing walk (`src/document/graphRewrite.ts`); a child that moves
  to another parent is the same operation from the other end.
- **D9 — Non-goals, stated so they are not smuggled in.** No directory-per-level writes; no ancestor
  written into text or `tags::`; no change to how `#tag` and `tags::` are *spelled*; no hierarchical
  **property** keys (`a/b:: …` is a different feature, not this one); no graph-wide tag index
  implied — the tree is as complete as the tag universe already is (ADR 0087's own limit).


## Phases

Each phase is a shippable slice with the test that pins it. Nothing before Phase 2 changes what a
query returns, and nothing before Phase 3 changes what a tag declares.

| Phase | What ships | Pinned by |
|---|---|---|
| **0 — ground truth** (test-only, no behaviour change) | `#trip/india` parses as ONE inline tag; `blockTagNames` returns it whole; `(tag "trip/india")` is exact; a tag page name round-trips through the page codec (`trip/india` ↔ `trip___india`); the tag universe lists a namespaced tag | a kernel `htags` test + `src/tagIndex.test.ts` + an `src/editor/queryBuilder` test |
| **1 — the tree, display only** | `src/tagHierarchy.ts` (`ancestors`, `descendantTags`, O(depth)/O(seen)); the tag page's children list and crumb; chips show parent and leaf | `src/tagHierarchy.test.ts` + `TagPageHeader.test.tsx` |
| **2 — roll-up reads** | `(tag-namespace "x")` in TQL and the OG front-end; the tag page's default view; the calendar's tag sources | a `crates/tine-core` query test + a `tagPageTable` test |
| **3 — inheritance** | `tagSchemaFields`/`tagSchemaBuiltins`/`tagColor` walk the chain; the declaring tag is still what the row names | `src/tagSchema.test.ts` + `BlockProperties.test.tsx` |
| **4 — creation** | the picker's tree completion; `createTagPage` (guarded, one undo unit); the parent's page created with the first child | `src/editor/autocomplete.test.ts` + `src/tagFields.test.ts` |
| **5 — the surfaces** | group-by root tag in a board; the tag column's chips; HTML export; the mobile/desktop pass | the sheet and export suites |

## Open questions — answer with evidence before Phase 2

1. **Does the vendored parser accept `/` inside an *inline* `#tag`**, or only in `#[[…]]`? The rename
   test's comment says a slash is tag-safe; `crates/tine-core/src/refs.rs` (`tag_tokens_for`) is the
   authority. Phase 0 answers it with a test either way — if the answer is "only bracketed", D1
   applies to `#[[trip/india]]` and the bare form needs the scanner widened.
2. **Is a fileless namespace parent reachable today?** `src/types.ts` names it, but can a route open
   `trip` when `pages/trip.md` does not exist? If not, D2's lazy creation is not lazy — it is
   required, and Phase 4 moves earlier.
3. **Does `(all-page-tags)` already include a child?** It answers for pages some page names in
   `tags::`, so it should — verify, because the picker's tree view depends on it.
4. **Logseq-authored graphs:** the codec also reads legacy dotted stems (`Archive.Beta`) — confirm a
   `___`-named page on disk decodes to the tag a person typed, rather than to a second tag.
5. **Cost.** `tagNames()` is bounded by the working set (ADR 0087's stated limit) and a roll-up is a
   scan over that set: a tree view must say what it cannot see rather than presenting itself as
   graph-wide, and Phase 2 needs a cost check on a large graph.

## Risks and costs

- **A parent becomes a report.** `trip` as a roll-up can be large, so its default view may need the
  table rather than an outline, and the tag page's cost grows with its subtree.
- **Inheritance is a walk.** "What does this tag declare" becomes O(depth) chained page-property
  reads — cheap, but it must be *cached* the way `tagSchema`'s reads are today, or opening a panel
  pays for the chain repeatedly.
- **Two spellings of one fact are the danger this design exists to avoid.** Every rule above is
  written so the ancestor is never materialised: no write path may ever put `trip` into a
  `trip/india` record's `tags::`.

## Where this is decided

**ADR 0100 — "A namespaced tag implies its ancestors"** should record D1–D9 before Phase 1, with
this file then demoted to a status log (the way `lifeos-status.md` follows `lifeos.md`).


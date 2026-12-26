// Which names are TAGS (ADR 0087). A tag is a page, but not every page is a tag,
// so the tags editor must never offer the page list — that is what made a tag look
// like an ordinary page. Three sources, unioned:
//
//  1. **declared** — the graph's own answer, through the ONE query engine:
//     `(all-page-tags)` (OG `rules.cljc:96-98`, `Attr::UsedAsTag`) answers the
//     pages some page names in `tags::`. Graph-wide; one read per data revision.
//  2. **seen** — the inline `#tags` and `tags::` values of the pages this session
//     holds (the journals feed is loaded, so a tag typed on any feed day counts,
//     and so does one on a page a pane or a route loaded).
//  3. **self-declared** — a page that says what its records look like IS the
//     database for them (ADR 0087: `tagPageTable.tagTableEnabled`, the SAME
//     answer the page renders itself from — `tine.tag-table:: true` or a declared
//     `tine.fields::`). Such a page is a tag the moment it is created, before any
//     block carries it — which is exactly the case that made the editor offer
//     "Create #test" for a `test` tag page the person had just given a schema.
//     Read off the pages this session can read (a property needs its page
//     loaded), so it is bounded by the working set, not the graph.
//
// Known limit, stated rather than hidden (ADR 0087): a tag first used on a page
// this session never loaded is not *suggested* until that page loads or a page
// declares it. Typing a brand-new tag always works — the write path is unchanged
// (ADR 0027) — and the tag it writes then belongs to the graph. Making the
// suggestion set graph-wide needs a backend tag index (one cached pass over the
// block facets); the frontend must not pretend to that completeness.
import { createMemo, createRoot, createSignal } from "solid-js";
import { backend } from "./backend";
import { graphOwner, latestOwner, readOwned } from "./owned";
import { changedAny, pageChangeKey } from "./changeKeys";
import { graphEpoch } from "./graphSession";
import { blockProperty, childIds, formatForBlock, loadedPages, node, pageRoots } from "./document";
import { tagTableEnabled } from "./tagPageTable";
import { tagNamesInPropertyValue } from "./tags";
import { facetsOf } from "./render/facets";

/** Strip the display `#`, so `#fruit` and `fruit` are the same tag. */
export function bareTag(tag: string): string {
  return tag.trim().replace(/^#+/, "");
}

function collect(subtree: readonly string[], out: Set<string>): void {
  for (const id of subtree) {
    const block = node(id);
    if (!block) continue;
    for (const tag of facetsOf(block.raw, formatForBlock(id)).tags) {
      const name = bareTag(tag);
      if (name) out.add(name);
    }
    // A tag also lives in the block's `tags::` property (ADR 0027 lists both
    // spellings), so a loaded page's property tags are tags of the graph too. The
    // property's OWN reader spells them (`tags.ts` `tagNamesInPropertyValue`: bare,
    // bracketed or `#`-prefixed — the same reader the block projection uses), so
    // `[[Work Meals]]` names the tag `Work Meals`, never a second `[[Work Meals]]`.
    for (const name of tagNamesInPropertyValue(blockProperty(id, "tags") ?? "")) {
      if (name) out.add(name);
    }
    collect(childIds(id), out);
  }
}

/** The inline `#tags` of a page's whole subtree (`undefined` page ⇒ none). Walks
 *  only that page, so it stays cheap enough to read while a block is edited. */
export function pageTagNames(page: string | undefined): string[] {
  if (!page) return [];
  const out = new Set<string>();
  collect(pageRoots(page), out);
  return [...out];
}

/** The tags a block carries now, in file order: inline `#tags` first (what the
 *  outline shows), then `tags::` property values. Deduplicated case-insensitively
 *  — the same identity the tag write uses. */
export function blockTagNames(id: string): string[] {
  const block = node(id);
  if (!block) return [];
  return blockTagNamesFrom(facetsOf(block.raw, formatForBlock(id)).tags, id);
}

/** The same list, given the block's inline tags a caller ALREADY holds (the block's
 *  own cached facets) — so the property panel, which sits beside a live editor, adds
 *  no parse of its own while a block is typed in. */
export function blockTagNamesFrom(facetsTags: readonly string[], id: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (tag: string): void => {
    const name = bareTag(tag);
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      out.push(name);
    }
  };
  for (const tag of facetsTags) push(tag);
  // The property's values, read by the property's own reader (a bracketed `[[Work Meals]]`
  // is ONE tag, the same one an inline `#[[Work Meals]]` names) — the reader the block
  // projection uses, so the chips here and the tag facet can never disagree.
  for (const value of tagNamesInPropertyValue(blockProperty(id, "tags") ?? "")) push(value);
  return out;
}

/** The tags of every page this session holds — the feed, and the pages a route,
 *  sidebar item or pane loaded without joining it (`loadedPages`). */
function loadedTags(): string[] {
  const out = new Set<string>();
  for (const page of loadedPages()) collect(page.roots, out);
  return [...out];
}

/** The pages this session holds that DECLARE THEMSELVES a tag: a page that says what its
 *  records look like is the database for them (ADR 0087 — the same `tagTableEnabled` answer
 *  Page.tsx renders the page from), so it is a tag before any block carries it. A journal or a
 *  guide page is never one (Page.tsx's own test). O(pages held + their pre-blocks). */
function selfDeclaredTagPages(): string[] {
  const out: string[] = [];
  for (const page of loadedPages()) {
    if (page.kind !== "page" || page.guide || page.readOnly) continue;
    if (tagTableEnabled(page.name)) out.push(page.name);
  }
  return out;
}

let installed: { tagNames: () => string[]; refresh: () => void } | null = null;

/** The graph's tag names, reactive: read it inside a memo or JSX and the list
 *  follows the loaded pages (ADR 0087). `page` adds the page being edited, whose
 *  tags are the likeliest next suggestion. */
export function tagNames(page?: string): string[] {
  const names = new Set(ensureInstalled().tagNames());
  for (const tag of pageTagNames(page)) names.add(tag);
  return [...names];
}

/** Re-ask the query engine which pages the graph uses as tags. Called when the tags
 *  editor opens — the one moment the answer is used — so an unopened editor costs
 *  nothing and no reader subscribes to a global revision counter. */
export function refreshTagIndex(): void {
  ensureInstalled().refresh();
}

function ensureInstalled(): { tagNames: () => string[]; refresh: () => void } {
  if (installed) return installed;
  installed = createRoot(() => {
    const [declared, setDeclared] = createSignal<readonly string[]>([]);
    const owners = {};
    let inFlight = false;
    let boundTo = graphEpoch();
    /** Ask the query engine for the declared tags. A graph that cannot answer (no
     *  query support, a refusal) leaves the list without its declared half rather
     *  than blocking the editor: suggestions are never a write gate. */
    const refresh = (): void => {
      const epoch = graphEpoch();
      if (epoch !== boundTo) {
        // A graph switch keeps its own tags; the previous graph's names must never
        // leak into a suggestion list.
        boundTo = epoch;
        setDeclared([]);
      }
      if (inFlight) return;
      inFlight = true;
      void (async () => {
        try {
          const owner = latestOwner(owners, "graph-tags", graphOwner());
          const parsed = await readOwned(owner, backend().parseQuery("(all-page-tags)", "macro_query"));
          if (parsed.kind === "stale") return;
          const answer = await readOwned(owner, backend().queryRun(parsed.value.query, parsed.value.view));
          if (answer.kind === "stale") return;
          const rows = answer.value.anchor === "page" ? answer.value.pages : [];
          setDeclared(rows.map((row) => bareTag(row.name)).filter(Boolean));
        } catch {
          // Nothing to report to the user: an empty suggestion list is honest, and
          // every tag can still be typed.
        } finally {
          inFlight = false;
        }
      })();
    };
    const seen = createMemo(() => {
      // Any content change on a page this session holds can change which tags the graph
      // has shown us, so this is what the scan re-runs on.
      changedAny(loadedPages().map((page) => pageChangeKey(page.name)));
      return loadedTags();
    });
    // The pages that declare themselves tags (see `selfDeclaredTagPages`). Reactive off the
    // pages held and their pre-blocks, so a tag page created or given a schema in this session
    // is suggested at once — the report this answers: a fresh `test` tag page set up with a
    // schema was offered as "Create #test" because nothing carried `#test` yet.
    const selfDeclared = createMemo(() => selfDeclaredTagPages());
    const tagNames = createMemo(() => {
      const names = new Set<string>(declared());
      for (const name of seen()) names.add(name);
      for (const name of selfDeclared()) names.add(name);
      return [...names].sort((a, b) => a.localeCompare(b));
    });
    return { tagNames, refresh };
  });
  return installed;
}

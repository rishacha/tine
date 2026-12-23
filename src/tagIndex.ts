// Which names are TAGS (ADR 0087). A tag is a page, but not every page is a tag,
// so the tags editor must never offer the page list — that is what made a tag look
// like an ordinary page. Two sources, unioned:
//
//  1. **declared** — the graph's own answer, through the ONE query engine:
//     `(all-page-tags)` (OG `rules.cljc:96-98`, `Attr::UsedAsTag`) answers the
//     pages some page names in `tags::`. Graph-wide; one read per data revision.
//  2. **seen** — the inline `#tags` of the pages this session has loaded (the
//     journals feed is loaded, so a tag typed on any feed day counts) plus the
//     page being edited.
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
import { blockProperty, childIds, formatForBlock, mainPages, node, pageRoots } from "./document";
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
    // spellings), so a loaded page's property tags are tags of the graph too.
    for (const value of (blockProperty(id, "tags") ?? "").split(",")) {
      const name = bareTag(value);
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
  for (const value of (blockProperty(id, "tags") ?? "").split(",")) push(value);
  return out;
}

/** The tags of every page this session has loaded. */
function loadedTags(): string[] {
  const out = new Set<string>();
  for (const page of mainPages()) collect(page.roots, out);
  return [...out];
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
      // Any content change on a loaded feed page can change which tags the graph
      // has shown us, so this is what the scan re-runs on.
      changedAny(mainPages().map((page) => pageChangeKey(page.name)));
      return loadedTags();
    });
    const tagNames = createMemo(() => {
      const names = new Set<string>(declared());
      for (const name of seen()) names.add(name);
      return [...names].sort((a, b) => a.localeCompare(b));
    });
    return { tagNames, refresh };
  });
  return installed;
}

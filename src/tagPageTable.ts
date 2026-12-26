// Which pages show their tagged blocks as a table — the LifeOS rule "every tag is a
// table" (ADR 0087, `.plans/lifeos.md` §2.1–2.2). It lives in its own module rather
// than in Page.tsx (a 1500-line production file at the size limit) and decides nothing
// about the render: it is one page-property question, answered from the store.
//
// `tine.tag-table::` decides explicitly:
//   - `true`  → the table is on, whatever else the page declares;
//   - `false` → off, so a page that declares a schema can still be an ordinary page;
//   - absent  → on when the page declares a schema (`tine.fields::`), because a page
//     that says what its tagged blocks look like IS the database for them.
//
// Nothing here writes: `tine.tag-table::` is written by the page header's Table toggle
// (Page.TagTableToggle), never by a render or a read.
import { clearOnBindingInvalidated } from "./binding";
import { readPageProperty, setPageProperty } from "./document";
import { SCHEMA_FIELDS_PROP } from "./tagSchema";
import type { RefGroup } from "./types";

/** The page property the Table toggle writes. */
export const TAG_TABLE_PROP = "tine.tag-table";

export function tagTableEnabled(pageName: string): boolean {
  const declared = readPageProperty(pageName, TAG_TABLE_PROP)?.trim().toLowerCase();
  if (declared === "true") return true;
  if (declared === "false") return false;
  return !!readPageProperty(pageName, SCHEMA_FIELDS_PROP)?.trim();
}

/** Whether the graph USES this page as a tag: some block in these rows CARRIES the page's name as
 *  one of its own tags (`#name` inline, or `tags:: name`) — ADR 0087's definition, read off the
 *  block's tag facet. The rows alone are references, and a plain `[[name]]` link matches those too,
 *  so the facet decides: a page something merely links to is not a tag page. O(rows). */
export function taggedByBlocks(groups: readonly RefGroup[] | undefined, name: string): boolean {
  const key = name.trim().toLowerCase();
  return (groups ?? []).some((group) =>
    group.blocks.some((block) => (block.tags ?? []).some((tag) => tag.trim().toLowerCase() === key)));
}

/** The pages this GRAPH has already considered for the "a tag opens as its table" mark: one
 *  attempt per page, so a reader who undoes the mark is not answered by writing it again. It
 *  names graph content (page names), so it ends with its graph (I-21, `clearOnBindingInvalidated`):
 *  a switched graph's pages were never marked, and considering them afresh is exactly right. */
const markAttempted = new Set<string>();

clearOnBindingInvalidated(() => {
  markAttempted.clear();
});

/** Test hook: forget which pages were considered. The mark is once per page per graph, so a
 *  test that needs the FIRST look must start from a clean slate. */
export function resetTagTableMarkForTest(): void {
  markAttempted.clear();
}

/** EVERY TAG IS A TABLE (ADR 0087). A page marks itself ONCE, the first time the graph shows it is
 *  USED AS A TAG (`tine.tag-table:: true`), and that one property is then the rule every surface
 *  already follows: the Table toggle, the tag's banner and properties, the table itself, and the
 *  page no longer being an editable outline. Guards: an explicit `true`/`false` is never
 *  overridden, nothing is written for a read-only page or a guide (and the guarded write refuses
 *  anyway), and a page is marked at most once per graph. Returns whether this call wrote it. */
export function markTagPageAsTable(pageName: string, tagged: boolean, writable: boolean): boolean {
  if (!tagged || !writable || markAttempted.has(pageName)) return false;
  if (readPageProperty(pageName, TAG_TABLE_PROP) !== null) return false;
  markAttempted.add(pageName);
  setPageProperty(pageName, TAG_TABLE_PROP, "true");
  return true;
}

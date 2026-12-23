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
import { readPageProperty } from "./document";
import { SCHEMA_FIELDS_PROP } from "./tagSchema";

/** The page property the Table toggle writes. */
export const TAG_TABLE_PROP = "tine.tag-table";

export function tagTableEnabled(pageName: string): boolean {
  const declared = readPageProperty(pageName, TAG_TABLE_PROP)?.trim().toLowerCase();
  if (declared === "true") return true;
  if (declared === "false") return false;
  return !!readPageProperty(pageName, SCHEMA_FIELDS_PROP)?.trim();
}

// Which accepted properties an editor hides because a DEDICATED ZONE already edits them
// (ADR 0087's tags-page model). A block whose tags DECLARE columns (`tine.fields::` on the tag
// page) has those columns in the tag page's table and in the block's own property rows, so the
// raw buffer must not also offer them as text — clicking the block to write its body must not
// put `date::`, `amount::`, `at::` under the caret where a keystroke can mangle them.
//
// `at::` is the creation stamp TINE writes (a journal-created record) and nobody types: it is
// metadata, so it stays out of the buffer whether or not the tags declare it. Hidden values
// remain authored data — the editor session rejoins them on commit and `isEditorEmpty` still
// counts them (editor/properties.ts), so nothing is lost by hiding them.
//
// The block's OWN `tags::` line is the same case (ADR 0095): the tags row of the block's panel
// (and the tag chips) is where a block's tags are edited, so a tag the app applied must not
// appear as a line in the sentence the person is typing. Two exemptions, both about a buffer
// that has no other editor: the page's own property block (GH #138 — its `alias::`/`tags::`
// lines ARE the page preamble) and a block whose whole content is properties (a block that is
// nothing but `tags:: a` would otherwise read as empty and be uneditable).
import { ensurePageLoaded, pageByName, reportPageLoadRefusal } from "../document";
import { backend } from "../backend";
import { clearOnBindingInvalidated } from "../binding";
import { graphOwner, readOwned } from "../owned";
import { resolvedTarget } from "../pageIndex";
import { tagPageName } from "../tagColors";
import { tagSchemaFields } from "../tagSchema";
import { RECORD_KEYS } from "../render/recordKeys";
import type { HidePolicy } from "./properties";

/** A `configured` policy ADDING the tag page's declared columns (and Tine's record keys, and —
 *  unless `keepTagsLine` — the block's own `tags` row) that this block ACTUALLY carries to the
 *  built-ins the kernel already hides. `sheetCell` keeps the sheet-cell projection's `tine.*`
 *  rows hidden as well, so a cell editor and the ordinary editor agree. **Null when the block
 *  has none of them**, so an ordinary block keeps the base policy byte-for-byte (a configured
 *  policy is a different kernel policy, not a no-op). O(tags, their schemas, this block's
 *  properties). */
export function tagColumnHide(
  tags: readonly string[],
  properties: readonly (readonly [string, string])[],
  opts: { sheetCell?: boolean; keepTagsLine?: boolean } = {},
): HidePolicy | null {
  const present = new Set(properties.map(([key]) => key.trim().toLowerCase()));
  const named = [...tagSchemaFields(tags).map((field) => field.key), ...RECORD_KEYS, ...(opts.keepTagsLine ? [] : ["tags"])];
  const keys = named.filter((key) => present.has(key.trim().toLowerCase()));
  if (keys.length === 0) return null;
  return { kind: "configured", keys, ...(opts.sheetCell ? { sheet_cell: true } : {}) };
}

// A tag's declared columns live on the TAG PAGE (`tine.fields::`), so a tag page OUTSIDE the
// working set reads as "declares nothing" and the very lines this module hides come back as
// editable text. The editor asks for the pages it needs; the schema reader stays a pure read.
// One owned read per EXISTING page (the index answers existence without loading it), deduped by
// the store itself — a loaded page is skipped — and by an in-flight set that is dropped with the
// binding, so nothing here outlives the graph that named it (resolveBatch's shape).
const reading = new Set<string>();
clearOnBindingInvalidated(() => reading.clear());

/** Ensure every tag page among `tags` is loaded, so {@link tagColumnHide} can read its schema.
 *  Fire-and-forget: the store update makes the editor recompute. O(1) when nothing is missing. */
export async function loadTagSchemaPages(tags: readonly string[]): Promise<void> {
  for (const tag of tags) {
    const name = tagPageName(tag);
    if (!name || reading.has(name) || pageByName(name)) continue;
    // A page the index knows is ABSENT has no file to read; an unknown one (no inventory yet) is
    // attempted, because refusing would keep the columns visible exactly when the app is starting.
    if (resolvedTarget(name, "page")?.kind === "absent") continue;
    reading.add(name);
    try {
      const result = await readOwned(graphOwner(), backend().getPage(name, "page"));
      if (result.kind === "stale") continue;
      if (!result.value) continue;
      const refusal = ensurePageLoaded(result.value);
      // A slot already holding a DIFFERENT file for this tag page leaves its schema unreadable, so
      // the columns stay visible in the editor: surface the refusal (deduped while it is visible)
      // rather than hiding nothing and looking broken.
      if (refusal) reportPageLoadRefusal(refusal);
    } catch {
      // A tag page that cannot be read stays "declares nothing": the editor hides what it can,
      // never less than before.
    } finally {
      reading.delete(name);
    }
  }
}

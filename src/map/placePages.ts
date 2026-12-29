// A place is a PAGE (ADR 0098/0099): the page owns the coordinate pair in its own `location::` and
// carries a `{{map}}` block, so "where is this?" is one page a person can open — and a record that
// names a place names that page (`location:: [[Fort Kochi]]`). A surface that must DRAW the place —
// the square beside a value, the label of a `geo` column, a block's own `location::` row — therefore
// has to READ that page, and a place page outside the working set would otherwise read as "names no
// place at all" (the very gap `editor/tagColumnHide` closes for a tag's declared columns).
//
// One owned read per EXISTING page (the index answers existence without loading it), deduped by the
// store itself — a loaded page is skipped — and by an in-flight set that is dropped with the
// binding, so nothing here outlives the graph that named it (resolveBatch's shape).
import { ensurePageLoaded, pageByName, reportPageLoadRefusal } from "../document";
import { backend } from "../backend";
import { clearOnBindingInvalidated } from "../binding";
import { graphOwner, readOwned } from "../owned";
import { resolvedTarget } from "../pageIndex";

const reading = new Set<string>();
clearOnBindingInvalidated(() => reading.clear());

/** Ensure every page among `names` is loaded, so a place read (`map/place.ts`) can answer with the
 *  coordinates that page declares. Fire-and-forget: the store update makes the drawing surface
 *  recompute. O(1) when nothing is missing. */
export async function ensurePlacePages(names: Iterable<string>): Promise<void> {
  for (const name of names) {
    const page = name.trim();
    if (!page || reading.has(page) || pageByName(page)) continue;
    // A page the index knows is ABSENT has no file to read; an unknown one (no inventory yet) is
    // attempted, because refusing would leave the place unread exactly when the app is starting.
    if (resolvedTarget(page, "page")?.kind === "absent") continue;
    reading.add(page);
    try {
      const result = await readOwned(graphOwner(), backend().getPage(page, "page"));
      if (result.kind === "stale") continue;
      if (!result.value) continue;
      const refusal = ensurePageLoaded(result.value);
      // A slot already holding a DIFFERENT file for this page leaves its place unreadable, so the
      // value keeps the text it wrote: surface the refusal (deduped while it is visible) rather
      // than showing a place the app could not read.
      if (refusal) reportPageLoadRefusal(refusal);
    } catch {
      // A place page that cannot be read stays "names no place": the value keeps its own text.
    } finally {
      reading.delete(page);
    }
  }
}

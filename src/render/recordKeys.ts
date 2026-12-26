// The keys TINE writes ABOUT a block, rather than properties an author typed: today just
// `at::`, the record timestamp ADR 0088 gives a calendar-created block and the journal
// creation stamp writes, plus the two zone keys a planned record may declare: `tz::`, the zone
// its dates are written in, and `end-tz::`, the zone its END is written in (a flight's arrival
// zone). Those two are authored by the user, but they are read the way `at::` is — metadata
// about the record's CLOCK rather than a property naming a page — so a zone never becomes a
// page of its own and never becomes a tag page's column. ONE source of truth, because the
// same question is asked in three
// places — whether a property KEY reads as a page (render/PropertyKey), whether its VALUE is
// a day to follow (components/PagePropertyValue and the sheet's date chip), and whether the
// editor hides it (editor/tagColumnHide) — and a second list would drift from the first.
//
// Why they are NOT property pages: a property page (Logseq's `property-cp`, gated by
// `:property-pages/enabled?`) is a place an author navigates to, and a record stamp is
// metadata nobody types and nobody follows. Tine's own keys render as plain text; every
// property the author DOES write keeps its page and the day link its value names.
import { propertyKeyNorm } from "../propertyKey";

/** The keys Tine itself writes, as `propertyKeyNorm` spells them. */
export const RECORD_KEYS: readonly string[] = ["at", "tz", "end-tz"];

/** Whether `key` (however spelled) is one of Tine's own record keys. O(keys). */
export function isRecordKey(key: string): boolean {
  return RECORD_KEYS.includes(propertyKeyNorm(key));
}

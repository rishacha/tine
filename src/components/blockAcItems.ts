// The link picker's candidates: the `#` and `[[` rows the block editor offers as you type a
// page name.
//
// A `#` candidate APPLIES a tag to the BLOCK — its own `tags::` property, through the ONE
// property writer (`sheet/fields.ts` `writeTagPropertyDelta`) — and inserts NOTHING into the
// sentence: no gesture of this app places `#tag` in a person's text (ADR 0095). A `[[`
// candidate is a page LINK, which IS text by definition, so it still inserts `[[name]]`.
//
// It lives here, not in Block.tsx, because that file is over the production size ratchet
// (docs/og-size-ratchet.md, `src/ogEnforcement.test.ts`) and a picker row is not the render path.
import { t } from "../i18n";
import { aliasOfLabel, pageInsert, type Trigger } from "../editor/autocomplete";
import { navigationName } from "../pageIndex";
import type { AcItem } from "./blockAcItem";

/** A `#`/`[[` trigger's own reading: the `page` context is the `[[` LINK (text); every other
 *  link reading is the `#` one, which APPLIES the tag (ADR 0095). */
type LinkKind = Trigger["kind"];

/** One candidate for a page the graph HAS. `sub` is lazy (a getter), so the alias line costs
 *  nothing until the row renders. O(1). */
export function pageOrTagItem(kind: LinkKind, name: string): AcItem {
  const sub = () => aliasOfLabel(name, navigationName(name));
  return kind === "page"
    ? { label: name, insert: pageInsert(name), get sub() { return sub(); } }
    : { label: `#${name}`, applyTag: name, get sub() { return sub(); } };
}

/** The Create row for a name the graph does not have yet: `[[name]]` for a link, and for a TAG
 *  the same rule as an existing one — the name applied to the block, no text (ADR 0095). */
export function createPageOrTagItem(kind: LinkKind, name: string): AcItem {
  return kind === "page"
    ? { get label() { return t("editor-block-create", { name }); }, insert: pageInsert(name) }
    : { get label() { return t("editor-block-create-tag", { name }); }, applyTag: name };
}
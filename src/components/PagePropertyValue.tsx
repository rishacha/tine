import { createMemo, For, Show, type JSX } from "solid-js";
import type { Format } from "../render/ast";
import {
  isLinkablePropertyKey,
  isQuotedPagePropertyValue,
} from "../render/block";
import { graphMeta } from "../graphSession";
import { InlineText, PageRef } from "../render/inline";
import { linkable_property_names } from "../render/wasm/lsdoc_wasm.js";
import { PAGE_ICON_PROPERTIES } from "../pageIconImage";
import { journalTitleForDate } from "../journal";
import { parseIsoDateLike } from "../sheet/typed";
import { isRecordKey } from "../render/recordKeys";

/** OG's linkable properties (alias/tags and every `:property/separated-by-commas`
 * key) display their parsed reference set, each comma item a page link.
 * Tokenization and plain-member extraction are shared with native property
 * atomization; the stored text stays untouched. Other properties retain their
 * inline text. */
export function PagePropertyValue(props: {
  propertyKey: string;
  value: string;
  format: Format;
  blockId?: string;
  macroExpansion?: boolean;
}): JSX.Element {
  const names = createMemo(() =>
    isLinkablePropertyKey(props.propertyKey, graphMeta()?.linkable_property_keys) && !isQuotedPagePropertyValue(props.value)
      ? linkable_property_names(props.value, props.format === "org")
      : [],
  );
  /** The day this value names, and whether it carries a clock time. A value that is a
   *  whole ISO date/time IS a time (`.plans/lifeos.md` §2.1): the block needs no declared
   *  schema for its timestamp to read as one and to lead to its day. */
  const time = createMemo(() => {
    // Tine's own record keys are not places (render/recordKeys): the stamp reads as text.
    if (isRecordKey(props.propertyKey)) return null;
    const parts = parseIsoDateLike(props.value);
    if (!parts) return null;
    const day = journalTitleForDate(props.value);
    return day ? { day, hasTime: parts.time !== null } : null;
  });
  return (
    <Show when={names().length > 0}
      fallback={<Show when={!PAGE_ICON_PROPERTIES.includes(props.propertyKey.toLowerCase()) && !isQuotedPagePropertyValue(props.value)} fallback={props.value}>
        <Show
          when={time()}
          fallback={<InlineText text={props.value} format={props.format} blockId={props.blockId} macroExpansion={props.macroExpansion} />}
        >
          {(at) => (
            <span class="date-chip time-badge" data-has-time={at().hasTime ? "true" : undefined} title={at().day}>
              {/* A date is a LINKED REFERENCE, so it wears the app's own reference: the
                  page link (`PageRef`) gives the link colour, the hover peek, the
                  sidebar/pane modifiers and the context menu — and it owns the click, so
                  the row's editor cannot also open. The alias keeps the stored
                  `YYYY-MM-DD HH:MM:SS` on screen while the reference names the day. */}
              <PageRef name={at().day} alias={props.value.trim()} blockId={props.blockId} />
            </span>
          )}
        </Show>
      </Show>}>
      <For each={names()}>
        {(name, index) => <>{index() > 0 ? ", " : ""}<PageRef name={name} alias={name} blockId={props.blockId} /></>}
      </For>
    </Show>
  );
}

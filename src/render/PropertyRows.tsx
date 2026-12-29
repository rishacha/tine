import { For, Show, createEffect, createMemo, type JSX } from "solid-js";
import type { Format } from "./ast";
import { PropertyKey } from "./PropertyKey";
import { PagePropertyValue } from "../components/PagePropertyValue";
import { isRenderHiddenProp, propertyKeyNorm } from "./block";
import { graphMeta } from "../graphSession";
import { isCommentBlock, isCommentPresentationKey } from "../comments";
import { isRecordKey } from "./recordKeys";
import { node as docNode } from "../document";
import { parseIsoDateLike } from "../sheet/typed";
import { openDatePicker } from "../ui";
import { t } from "../i18n";
import { parseGeoValue, type GeoValue } from "../map/geo";
import { isLocationKey, pageLocation } from "../map/place";
import { ensurePlacePages } from "../map/placePages";
import { pageNameOf } from "../sheet/shown";
import { hideMapHover, showMapHover } from "../map/hover";

// OG block.cljs property-cp/properties-cp: a linked key and one row per key.
// Duplicate values collapse in file order (last wins), as extract-properties.
export function PropertyRows(props: {
  entries: [string, string][]; format: Format; blockId?: string; macroExpansion?: boolean;
  /** Supplied only by a caller that can write this block: the row's key and value
   *  then become the controls that open the property editor. The click position
   *  comes with them, so the popup can anchor to the row. A read-only projection
   *  (an embed, the reference panel, a search preview) passes neither, so its
   *  markup is unchanged. */
  onEditKey?: (key: string, value: string, e: MouseEvent) => void;
  onEditValue?: (key: string, value: string, e: MouseEvent) => void;
}): JSX.Element {
  const visible = createMemo(() => {
    // Margin comments (vision §3.7): `author` is the block's author chip and a
    // comment's quote keys are its header, so neither shows as a row.
    const comment = props.blockId !== undefined
      && isCommentBlock(props.entries, (docNode(props.blockId)?.parent ?? null) !== null);
    return [...new Map(props.entries.map(([key, value]) =>
      [propertyKeyNorm(key), value] as const))].filter(([key]) =>
      // Tine's own record keys (ADR 0088) are metadata, never a row under the bullet: their
      // home is the properties zone, so they can never read as block text either.
      !isRecordKey(key)
      && !isRenderHiddenProp(key, graphMeta()?.block_hidden_properties ?? [])
      && (props.blockId === undefined || !isCommentPresentationKey(key, comment)));
  });
  /** A whole ISO date/time value is a time: the pencil beside its badge opens the
   *  calendar-and-clock picker (the one the sheet and the panel use). The badge itself is
   *  a LINK to that day, so the two gestures never collide. */
  const isTimeValue = (value: string): boolean => parseIsoDateLike(value) !== null;
  /** A `location::` value NAMES a place, so its row offers the map square on hover (ADR 0098).
   *  Every other key keeps exactly the row it had — the key is the contract, never a guess at
   *  whether some prose happens to look like a coordinate. A place is a PAGE (ADR 0098/0099): a
   *  pair IS a place, and a page link names the page that owns one, so the row reads that page's
   *  own `location::` through the same contract — and asks for the page when it is not loaded, so
   *  a `location:: [[Fort Kochi]]` still offers the square instead of nothing. */
  const placeOf = (key: string, value: string): GeoValue | null => {
    if (!isLocationKey(key)) return null;
    return parseGeoValue(value) ?? pageLocation(pageNameOf(value));
  };
  createEffect(() => {
    const named = visible().filter(([key, value]) => isLocationKey(key) && !parseGeoValue(value))
      .map(([, value]) => pageNameOf(value)).filter((name): name is string => !!name);
    if (named.length) void ensurePlacePages(named);
  });
  const openTimePicker = (key: string, value: string, e: MouseEvent): void => {
    const parts = parseIsoDateLike(value);
    if (!parts || !props.blockId) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    openDatePicker(
      props.blockId,
      { field: `prop:${key}` as `prop:${string}`, fieldType: parts.time !== null ? "datetime" : "date" },
      rect.left,
      rect.bottom + 4,
    );
  };
  return <Show when={visible().length > 0}>
    <span class="block-properties">
      <For each={visible()}>{([key, value]) => <span class="prop block-property">
        <span
          class="prop-key block-property-key"
          classList={{ "prop-editable": !!props.onEditKey }}
          onClick={props.onEditKey ? (e: MouseEvent) => { e.stopPropagation(); props.onEditKey?.(key, value, e); } : undefined}
        ><PropertyKey name={key} blockId={props.blockId} /></span>{": "}
        <span
          class="prop-value block-property-val"
          classList={{ "prop-editable": !!props.onEditValue }}
          onClick={props.onEditValue ? (e: MouseEvent) => { e.stopPropagation(); props.onEditValue?.(key, value, e); } : undefined}
          onPointerEnter={(e) => { const place = placeOf(key, value); if (place) showMapHover(place, e.currentTarget as HTMLElement); }}
          onPointerLeave={() => hideMapHover()}
        ><PagePropertyValue propertyKey={key} value={value} format={props.format} blockId={props.blockId} macroExpansion={props.macroExpansion} />
        {/* Only a writable row gets an editor: a published export, an embed and the
            reference panel pass no `onEditValue` and keep their markup unchanged. */}
        <Show when={props.onEditValue && isTimeValue(value)}>
          <button
            type="button"
            class="property-time-edit"
            aria-label={t("property-editor-value")}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); openTimePicker(key, value, e); }}
          >✎</button>
        </Show></span>
      </span>}</For>
    </span>
  </Show>;
}

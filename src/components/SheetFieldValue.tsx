import { For, Match, Show, Switch, createMemo, type JSX } from "solid-js";
import { blockRef, formatForPage } from "../document";
import { parseBlockRefValue, type RefResolution } from "../vocab/refValue";
import { openRefTarget } from "../blockRefActions";
import { internalLinkDest } from "../linkGesture";
import { focusedPaneId } from "../panes";
import { InlineText, PageRef } from "../render/inline";
import { isFormulaField, type FieldId, type FieldValue } from "../sheet/fields";
import { type FieldType } from "../sheet/config";
import { parseIsoDateLike } from "../sheet/typed";
import { cellView, isEnumFieldType, type CellView } from "../sheet/cellPresentation";
import type { FormulaValue } from "../sheet/formula";
import { markerLabelClickable } from "../editor/repeat";
import { journalTitleForDate } from "../journal";
import { t } from "../i18n";
import { DateChip } from "./DateChip";
import { isRecordKey } from "../render/recordKeys";
import { openPage } from "../router";
import { linkPageKind } from "../pageIndex";
import { parseGeoValue } from "../map/geo";
import { hideMapHover, showMapHover } from "../map/hover";

/** Render one field value in its declared presentation; read-only and O(value length).
 *  WHAT to show is `cellView` (shared with the static export); this only draws it. */
export function FieldValueView(props: {
  field: FieldId;
  fieldType?: FieldType;
  value: FieldValue | null;
  formulaValue?: FormulaValue | null;
  page: string;
  /** Resolves a `ref` cell's `((block-id))` to its vocabulary path (ADR 0086).
   *  Absent or returning null = "cannot say" → the cell keeps the raw token. */
  resolveRef?: (id: string) => RefResolution | null;
  onControlClick?: (e: MouseEvent) => void;
}): JSX.Element {
  const view = createMemo(() => cellView(props.field, props.fieldType, props.value, props.formulaValue, props.resolveRef));
  /** The place a geo-typed cell names, or null: only a column DECLARED `geo` gets the map
   *  square, so a bare coordinate pair in a text column stays text (ADR 0098). */
  const geoPlace = () =>
    props.fieldType === "geo" ? parseGeoValue(props.value?.raw ?? props.value?.text ?? "") : null;
  /** A `ref` cell whose value RESOLVES names a block, so the cell IS the link to it (ADR 0086):
   *  the job of a reference column — an expense column, a booking's own expense — is to take you
   *  to the record, not to spell out where it lives. A value that does NOT resolve (no vocabulary
   *  configured, or its page is not loaded) keeps the raw `((id))` and the picker, so the cell
   *  never claims a link it cannot follow. */
  const refTarget = () => {
    if (!(props.field.startsWith("prop:") && props.fieldType === "ref")) return null;
    const id = parseBlockRefValue(props.value?.raw ?? "");
    if (!id) return null;
    const resolved = props.resolveRef?.(id) ?? null;
    return resolved?.kind === "resolved" ? { id } : null;
  };
  const stopControlDoubleClick = (e: MouseEvent) => {
    if (!props.onControlClick) return;
    e.preventDefault();
    e.stopPropagation();
  };
  // An enum chip is a control (it opens the value menu). A TAG chip is a link: the chip
  // names a page, so clicking it opens that page — and a page the graph uses as a tag
  // shows its tagged blocks as a table (ADR 0087). Any other chip stays inert.
  const enumChip = () => props.field.startsWith("prop:") && isEnumFieldType(props.fieldType);
  const tagChip = () => props.field === "tags" || props.field === "prop:tags";
  // A date/datetime PROPERTY names a day, and a day is a page: the cell renders the app's
  // own page reference to it (`PageRef`), so a timestamp reads as a LINKED REFERENCE — the
  // tag chip's twin (ADR 0087), and what makes a record's `at:: 2026-…` something you can
  // follow. A value that is not a whole date falls back to the column's own control (the
  // picker), as does planning chrome (`SCHEDULED:`/`DEADLINE:`), whose chips are OG's tokens.
  // Tine's own record keys are not places (render/recordKeys): a timestamp column shows its
  // stamp as the chip's text — clicking still edits it — never as a link to the day it names.
  const timeChip = (text: string) => props.field.startsWith("prop:") && !isRecordKey(props.field.slice("prop:".length))
    && (props.fieldType === "date" || props.fieldType === "datetime" || (props.fieldType === undefined && parseIsoDateLike(text) !== null));
  const openTag = (name: string) => (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const target = name.trim();
    if (target) openPage(target, linkPageKind(target));
  };
  // The `page` column names the page a row LIVES on (§2.4): a tag page's table is a
  // view of blocks whose home is elsewhere, so the column goes to that home — the same
  // link the tag chip gives in the other direction (ADR 0087). The row's own click
  // (`openQueryResult`) already reaches it, so this needs no keyboard handler of its own.
  const pageChip = () => props.field === "page";
  const openHome = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const name = (props.value?.text ?? "").trim();
    if (name) openPage(name, linkPageKind(name));
  };
  const click = () => isFormulaField(props.field) ? undefined : props.onControlClick;
  const dbl = () => isFormulaField(props.field) ? undefined : stopControlDoubleClick;
  const is = <K extends CellView["k"]>(k: K) => {
    const v = view();
    return v.k === k ? (v as Extract<CellView, { k: K }>) : undefined;
  };
  return (
    <Switch>
      <Match when={is("error")}>
        {(v) => <span class="sheet-formula-error" title={v().message}>⚠</span>}
      </Match>
      <Match when={is("marker")}>
        {(v) => (
          <span
            class={`block-marker marker-${v().raw.toLowerCase()}`}
            classList={{ "marker-clickable": markerLabelClickable(v().raw) }}
            onClick={click()}
            onDblClick={dbl()}
          >
            {v().text}
          </span>
        )}
      </Match>
      <Match when={is("priority")}>
        {(v) => <span class={`block-priority priority-${v().raw}`} onClick={click()} onDblClick={dbl()}>{v().text}</span>}
      </Match>
      <Match when={is("date")}>
        {(v) => (
          <Show
            when={timeChip(v().text) && journalTitleForDate(v().text)}
            fallback={<span class={`date-chip ${v().cls}`} onClick={click()} onDblClick={dbl()}>{v().text}</span>}
          >
            {(day) => (
              /* A date/datetime PROPERTY names a day, so its cell shows the app's own page
                 reference: the value IS a linked reference — link colour, hover peek, the
                 sidebar/pane modifiers — exactly as in the block's own property rows. The chip
                 is the SAME badge a block carries, so the pencil that edits it (the shared date
                 picker) sits in the same place on every date in the app (ADR 0088/0091). */
              <DateChip
                tone={v().cls}
                extraClass="sheet-time-chip-link"
                editTitle={t("property-editor-value")}
                onEdit={props.onControlClick}
                onDblClick={dbl()}
              >
                <PageRef name={day()} alias={v().text} />
              </DateChip>
            )}
          </Show>
        )}
      </Match>
      <Match when={is("chips")}>
        {(v) => (
          <For each={v().values}>
            {(value) => (
              <span
                class="sheet-tag-chip"
                classList={{ "sheet-tag-chip-link": tagChip() }}
                onClick={enumChip() ? click() : tagChip() ? openTag(value) : undefined}
                onDblClick={enumChip() ? dbl() : undefined}
              >{value}</span>
            )}
          </For>
        )}
      </Match>
      <Match when={is("check")}>
        {(v) => (
          <input
            class="sheet-checkbox"
            type="checkbox"
            checked={v().checked}
            disabled={isFormulaField(props.field)}
            readOnly
            onClick={click()}
            onDblClick={dbl()}
          />
        )}
      </Match>
      {/* A rollup that skipped children shows its number, then the same disclosure the
          query footer shows (§9.4). No wrapper when there is nothing to disclose, so a
          plain formula cell's DOM is unchanged. */}
      <Match when={is("plain")}>
        {(v) => (v().note
          ? <span class="sheet-skip">{v().text}{v().note}</span>
          : <Show when={geoPlace()} fallback={<>{v().text}</>}>
              {/* A geo-typed value IS a place, so its cell offers the map square on hover —
                  the same affordance the block's own `location::` row gives (ADR 0098), with
                  the cell's text untouched. The square itself is the app's ONE hover card. */}
              {(place) => (
                <span
                  class="sheet-geo-value"
                  data-map-value
                  onPointerEnter={(e) => showMapHover(place(), e.currentTarget as HTMLElement)}
                  onPointerLeave={() => hideMapHover()}
                >{v().text}</span>
              )}
            </Show>)}
      </Match>
      <Match when={is("inline")}>
        {(v) => (
          <Show
            when={refTarget()}
            fallback={
              <Show when={pageChip()} fallback={<InlineText text={v().text} format={formatForPage(props.page)} />}>
                <span class="sheet-page-link" onClick={openHome}>{v().text}</span>
              </Show>
            }
          >
            {/* The reference the cell names: the path the resolver gave IS the text, and the
                cell follows it on a click (shift/ctrl/meta reach the sidebar, a pane or a new
                tab through the app's own link gesture). Editing the reference stays where it
                was — a double-click, or the cell's own handle. */}
            {(target) => (
              <span
                class="sheet-page-link sheet-ref-link"
                data-sheet-ref-link={target().id}
                title={v().text}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  openRefTarget(blockRef(target().id), internalLinkDest(e), focusedPaneId());
                }}
              >{v().text}</span>
            )}
          </Show>
        )}
      </Match>
    </Switch>
  );
}

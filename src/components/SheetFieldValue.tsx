import { For, Match, Show, Switch, createEffect, createMemo, createResource, type JSX } from "solid-js";
import { blockRef, formatForBlock, formatForPage, isBlockRefUuid, node as docNode } from "../document";
import type { RefResolution } from "../vocab/refValue";
import type { RefGroup } from "../types";
import { openRefTarget } from "../blockRefActions";
import { changed } from "../changeKeys";
import { graphOwner, readOwned } from "../owned";
import { readOr } from "../resourceRead";
import { blockRefTarget, refBatchRevision, resolveBlockBatched } from "../resolveBatch";
import { internalLinkDest } from "../linkGesture";
import { focusedPaneId } from "../panes";
import { InlineText, PageRef } from "../render/inline";
import { visibleBody } from "../render/block";
import { facetsFromDto, facetsOf } from "../render/facets";
import { isFormulaField, type FieldId, type FieldValue } from "../sheet/fields";
import { isShowsProperty, scalarFieldType, type FieldType } from "../sheet/config";
import { blockRefIdOf, pageNameOf, refTargetOf, shownValue } from "../sheet/shown";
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
import { ensurePlacePages } from "../map/placePages";
import { hideMapHover, showMapHover } from "../map/hover";

/** Where a cell's reference points, with everything a click needs: a block (with the resolver's
 *  own answer for where it lives, when this store does not hold it) or a page. */
type RefLink =
  | { kind: "block"; id: string; group?: RefGroup }
  | { kind: "page"; page: string };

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
  /** Does this column read THROUGH its value? A `ref`, a place (`geo`), or a declared
   *  `<type>:<property>` (ADR 0099) — every other column keeps its own spelling. */
  const through = () => props.fieldType === "ref" || props.fieldType === "geo" || isShowsProperty(props.fieldType);
  /** The block a `((uuid))` value names, whether or not this store has it. */
  const refId = () => (props.field.startsWith("prop:") && through() ? blockRefIdOf(props.value?.raw ?? props.value?.text ?? "") : null);
  /** A target OUTSIDE the working set — an expense homed on another day — is resolved through the
   *  app's ONE batched path, exactly as an inline `((id))` is: coalesced per tick, cached, and
   *  re-resolved when that block's own change key advances. The store stays the fast path: a block
   *  the editor holds is read live, never through the backend (`docNode(id)` in the source closes
   *  the resource the moment the page arrives). */
  const [batched] = createResource(
    () => {
      const id = refId();
      // The batch revision is part of the key: a read RETIRED by a graph-epoch change is not an
      // answer, so the cell re-asks instead of freezing its raw `((uuid))` as dead text.
      return id && isBlockRefUuid(id) && !docNode(id) ? `${id}\0${changed(`block:${id}`)}\0${refBatchRevision()}` : null;
    },
    async () => {
      const id = refId();
      if (!id) return null;
      const result = await readOwned(graphOwner(), resolveBlockBatched(id));
      return result.kind === "current" ? result.value : null;
    },
  );
  const group = (): RefGroup | null => readOr(batched, null, "the record a cell points at") ?? null;
  /** THE record this cell shows and links to: the store's node, or the resolver's own answer. */
  const record = () => group()?.blocks?.[0];
  /** WHAT this cell shows: its own value, or — for a column that points at a record and SHOWS a
   *  property of it (`actual=number:amount`, a `location` that names a place) — that record's
   *  property, read in one hop (ADR 0099). Everything below draws `shown()`, so a looked-up value
   *  is presented exactly as the type it was declared to have. */
  const shown = () => shownValue(props.fieldType, props.value, record());
  const view = createMemo(() => cellView(props.field, props.fieldType, shown(), props.formulaValue, props.resolveRef));
  /** The place a geo-typed cell names, or null: only a column DECLARED `geo` gets the map
   *  square, so a bare coordinate pair in a text column stays text (ADR 0098). A column that
   *  SHOWS a place reads the pair from the record its value points at — the store's node, or the
   *  resolver's answer for a page that is not loaded (ADR 0099) — so the square follows the
   *  reference. */
  const geoPlace = () =>
    scalarFieldType(props.fieldType) === "geo" ? parseGeoValue(shown()?.raw ?? shown()?.text ?? "") : null;
  /** A place IS a page (ADR 0098/0099): when the value names one, that page has to be in the
   *  working set for its own `location::` to answer with the pair the square draws. The cell asks
   *  for it — one owned read per existing page, deduped, dropped with the binding
   *  (`map/placePages`) — and the store update redraws this cell. Nothing waits on it: until the
   *  read lands the cell already reads as the place's name and is the link to it. */
  createEffect(() => {
    if (scalarFieldType(props.fieldType) !== "geo") return;
    const name = pageNameOf(props.value?.raw ?? props.value?.text ?? "");
    if (name) void ensurePlacePages([name]);
  });
  /** The record this cell's value POINTS AT, when the app can see it: the cell is then the LINK to
   *  it — a block reference lands on the page that holds the block, a page link on the page — and
   *  it looks like one (`.sheet-ref-link`). One click follows it through the app's own link
   *  gesture (shift → sidebar, ctrl/meta → a new tab, alt → the other pane) while a double click
   *  still edits the REFERENCE itself.
   *
   *  A plain `ref` column answers through the configured vocabulary (ADR 0086: tri-state, never a
   *  false “deleted” ⚠). A column that SHOWS a property answers through the store and the batched
   *  resolver, because reading that property needs no vocabulary. Every other column keeps its own
   *  spelling: a bare `((id))` in a text column is drawn by the renderer's own block reference. */
  const target = (): RefLink | null => {
    if (!props.field.startsWith("prop:") || !through()) return null;
    const raw = props.value?.raw ?? props.value?.text ?? "";
    const found = refTargetOf(raw);
    if (found) {
      if (props.fieldType !== "ref") return found;
      return found.kind === "block" && props.resolveRef?.(found.id)?.kind === "resolved" ? found : null;
    }
    // Not in the store, but the resolver answered: it knows the page and kind the block lives on,
    // which is the same answer an inline `((id))` click navigates by.
    const id = refId();
    const resolved = group();
    if (id && resolved) return { kind: "block", id, group: resolved };
    // A value that NAMES a page is the link to that page even when the page is not in the working
    // set: a page link's destination is the value's own words, and a place page is where the place
    // lives (ADR 0098/0101) — so `location:: [[Fort Kochi]]` reaches its map block without waiting
    // for a read. A `ref` column is exempt: its values are the configured vocabulary's `((id))`
    // tokens, and a page link written there is the app's own inline page reference, which the cell
    // must keep drawing (a `((uuid))` is different too: an id alone does not say where the block is).
    if (props.fieldType === "ref") return null;
    const page = pageNameOf(raw);
    return page ? { kind: "page", page } : null;
  };
  /** The record's own FACETS — from the live node when the editor holds it, from the resolver's
   *  DTO otherwise. The same reader the outline, the panel and every cell use, so a looked-up
   *  record is judged by its own state and never by a tag's field list. */
  const facets = () => {
    const found = target();
    if (!found || found.kind !== "block") return null;
    const live = docNode(found.id);
    if (live) return facetsOf(live.raw, formatForBlock(found.id));
    const dto = record();
    return dto ? facetsFromDto(dto) : null;
  };
  /** The marker the shown record carries (`TODO`, `DOING`, `DONE`…), or null. */
  const marker = (): string | null => facets()?.marker ?? null;
  /** A record that is NOT done yet is the plan's ESTIMATE, not a spent amount: a booking whose
   *  expense is still `TODO` reads as a scheduled cost, and the same column reads as the fact once
   *  that expense is `DONE` — one column, and the record itself says which. */
  const estimate = () => facets()?.done === false && marker() !== null;
  /** What the link's tooltip says: the record's own name, which the value alone may not carry. A
   *  block this store holds says its OWN first line — a ticket's number, an expense's quote — never
   *  the `((uuid))` the file writes; one only the resolver answered says the path it knows; and a
   *  value neither can name keeps the text it wrote. */
  const targetTitle = (): string | undefined => {
    const found = target();
    if (!found) return undefined;
    if (found.kind === "page") return found.page;
    const resolved = props.resolveRef?.(found.id);
    if (resolved?.kind === "resolved") return resolved.path;
    const live = docNode(found.id);
    if (live) return visibleBody(live.raw, formatForBlock(found.id))[0] ?? found.id;
    return group()?.path ?? props.value?.text;
  };
  /** Follow the reference: the block on its page, or the page itself. */
  const openTarget = (e: MouseEvent) => {
    const found = target();
    if (!found) return;
    e.preventDefault();
    e.stopPropagation();
    if (found.kind === "block") {
      const ref = found.group ? blockRefTarget(found.id, found.group) : blockRef(found.id);
      openRefTarget(ref, internalLinkDest(e), focusedPaneId());
    } else openPage(found.page, linkPageKind(found.page));
  };
  /** A stable name for the reference a test (or a stylesheet) can look for. */
  const refKey = (): string | undefined => {
    const found = target();
    return found ? (found.kind === "block" ? found.id : found.page) : undefined;
  };
  /** The reference link, so a plain value (a place, a looked-up amount) and an inline one wear
   *  the same thing. */
  const linkProps = () => ({
    class: "sheet-page-link sheet-ref-link",
    "data-sheet-ref-link": refKey(),
    title: targetTitle(),
    onClick: openTarget,
  });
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
          : <Show
              when={geoPlace()}
              fallback={
                <Show when={target()} fallback={<>{v().text}</>}>
                  <span {...linkProps()}>{v().text}</span>
                </Show>
              }
            >
              {/* A geo-typed value IS a place, so its cell offers the map square on hover — the
                  same affordance the block's own `location::` row gives (ADR 0098) — and when the
                  value POINTS AT a record (a place page, a block that carries the coordinates) the
                  same cell is the link to it, so shift-clicking opens the place in the sidebar and
                  its own `{{map}}` block is the map you pan (ADR 0099). The square itself stays the
                  app's ONE hover card. */}
              {(place) => (
                <span
                  class="sheet-geo-value"
                  classList={{ "sheet-ref-link": target() !== null, "sheet-ref-estimate": estimate() }}
                  data-sheet-ref-link={refKey()}
                  data-map-value
                  title={targetTitle()}
                  onPointerEnter={(e) => showMapHover(place(), e.currentTarget as HTMLElement)}
                  onPointerLeave={() => hideMapHover()}
                  onClick={openTarget}
                >
                  <Show when={marker()}>{(m) => <span class={`block-marker marker-${m().toLowerCase()}`}>{m()}</span>}</Show>
                  {v().text}
                </span>
              )}
            </Show>)}
      </Match>
      <Match when={is("inline")}>
        {(v) => (
          <Show
            when={target()}
            fallback={
              <Show when={pageChip()} fallback={<InlineText text={v().text} format={formatForPage(props.page)} />}>
                <span class="sheet-page-link" onClick={openHome}>{v().text}</span>
              </Show>
            }
          >
            {/* The cell IS the link to the record its value points at: the text is the resolver's
                path for a `ref` column (ADR 0086) and the SHOWN property for one that reads
                through the value (ADR 0099). One click follows it (shift → sidebar, ctrl/meta → a
                new tab, alt → the other pane); editing the reference itself stays where it was —
                a double click, or the cell's own handle. A record that is not done yet carries its
                marker here, so a plan reads as a plan and a spent amount as a fact. */}
            <span {...linkProps()} classList={{ "sheet-ref-estimate": estimate() }}>
              <Show when={marker()}>{(m) => <span class={`block-marker marker-${m().toLowerCase()}`}>{m()}</span>}</Show>
              {v().text}
            </span>
          </Show>
        )}
      </Match>
    </Switch>
  );
}

// The block's OWN property editor: `tine.view`, the schema, the vocabulary — the
// properties a block that owns a view keeps for itself. They are render-hidden in the
// block's presentation on purpose (render_facets.rs: the sheet consumes them as its
// configuration), so this panel is the one surface that shows and edits them as
// controls: `tine.view` as a Table/Grid/Board dropdown, every other property as a
// row, and a row that adds a new one (with suggestions). Writing goes through
// `setBlockProperty` — guarded, undoable, one unit — and a view switch runs the same
// steps as `/Board`. The panel renders only while it is open, so the block's rendered
// presentation is untouched when it is closed.
import { For, Show, createMemo, createSignal, type JSX } from "solid-js";
import { msg, render, t } from "../i18n";
import { parseIsoDateLike } from "../sheet/typed";
import { blockPageReadOnly, blockProperty, formatForBlock, node as docNode, setBlockProperty, setRaw, withUndoUnit } from "../document";
import { isRenderHiddenProp, propertyKeyNorm } from "../render/block";
import type { Facets } from "../render/facets";
import { graphMeta } from "../graphSession";
import { SHEET_VIEWS, builtinTypeLabel, fieldTypeLabel, type FieldType, type SheetView } from "../sheet/config";
import { cycleField, fieldLabel, readField, writeFieldVisibly } from "../sheet/fields";
import { editBlock } from "../render/parse";
import { openDatePicker } from "../ui";
import { journalTitleForDate } from "../journal";
import { PageRef } from "../render/inline";
import { pushToast } from "../toasts";
import { TINE_PROPERTY_KEYS, viewLabel } from "./PropertyEditor";
import { TagsEditor } from "./TagsEditor";
import { blockTagNamesFrom } from "../tagIndex";
import { inlineTagNames, moveInlineTagsToProperty } from "../tagFields";
import { SEEDABLE_BUILTINS, tagSchemaBuiltins, tagSchemaFields, type SeedableBuiltin } from "../tagSchema";
import { tagColorStyle } from "../tagColors";
import "./propertyEditor.css";

/** Whether a block OWNS view configuration — a `tine.view`/`tine.fields`/`tine.vocabulary`
 *  and friends (the render-hidden keys the panel edits as controls, `TINE_PROPERTY_KEYS`).
 *  Such a block's whole property list moves to the panel while it is open, so its text
 *  buffer stays body-only (Block.tsx's `manageProperties`); an ordinary block keeps editing
 *  its own properties inline, and a comment block keeps its `tine.quote-*` rows editable. */
export function ownsViewConfig(properties: readonly (readonly [string, string])[]): boolean {
  return properties.some(([key]) => TINE_PROPERTY_KEYS.includes(propertyKeyNorm(key)));
}

/** A substrate field's value as the text a row shows. `readField` hands back a bare string for
 *  most fields, and the parsed planning value (`{ text, raw }`) for a plan date, whose `text` is
 *  the timestamp without its `<…>` — what the picker round-trips. O(1). */
function fieldValueText(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  return (value as { text?: string } | null)?.text?.trim() || null;
}

export function BlockProperties(props: { id: string; facets: () => Facets; onClose: () => void }): JSX.Element {
  const writable = () => !!docNode(props.id) && !blockPageReadOnly(props.id);
  // The block's own cached facets (Block's `blockFacets`: seeded for a loaded block, and
  // the live edit session's own parse while it is edited) — so the panel derives its rows
  // and tags from the block's ONE parse, adds no parse of its own per keystroke, and can
  // render before the wasm parser is ready on a cold capture.
  const facets = createMemo(() => props.facets());
  // The rows are the properties a PERSON authors: a key the renderer hides is machine or
  // framework metadata (`id`, `collapsed`, the Logseq internals) and the panel is not
  // where anyone should meet it. The `tine.*` keys this app reads are the exception —
  // they ARE the block's authored configuration (ADR 0086).
  // `tags` is not a row here: the tags row below shows the block's tags as the very
  // chips the editor uses (ADR 0087), so the raw `tags::` line is never the place a
  // person meets or edits them.
  const rows = createMemo(() => facets().properties.filter(
    ([key]) => propertyKeyNorm(key) !== "tags" && (!isRenderHiddenProp(key, graphMeta()?.block_hidden_properties ?? [])
      || TINE_PROPERTY_KEYS.includes(propertyKeyNorm(key)))));
  const [draftKey, setDraftKey] = createSignal("");
  const [draftValue, setDraftValue] = createSignal("");
  /** The tags the block carries now — the chips, and what the editor edits. */
  const tags = createMemo(() => blockTagNamesFrom(facets().tags, props.id));
  /** What those tags DECLARE (ADR 0087): each tag page's `tine.fields::`, offered here AS A ROW
   *  (key, owner tag, declared type, an empty value cell) — and, when a field carries a starting
   *  value, written by the tag write itself, which is why this panel only offers what is missing.
   *  A key the block already has is dropped — the row above is where its value lives — and so is a
   *  key with no schema behind it. */
  const offered = createMemo(() => {
    const have = new Set(rows().map(([key]) => propertyKeyNorm(key)));
    return tagSchemaFields(tags()).filter((field) => !have.has(propertyKeyNorm(field.key)));
  });
  /** What those tags declare of the SUBSTRATE's own fields (`deadline`, `state`, …) and the block
   *  does not have yet (ADR 0093). Declaring one is how a class says a record of it HAS a plan date;
   *  the row's own control gives it (the picker, the marker cycle), exactly as the same field behaves
   *  everywhere else. A field the block already carries is not offered — the row above or the
   *  block's own chrome is where it lives. O(schema). */
  const offeredBuiltins = createMemo(() => tagSchemaBuiltins(tags()).filter((field) => readField(props.id, field.field) === null));
  /** The SUBSTRATE fields this record CARRIES — its marker (`state`), its `priority`, and its plan
   *  dates. They are not property lines (`tagSchema.ts`: "a built-in is not a property line"), so
   *  they had no row at all, and the two halves of this panel disagreed about them: `offeredBuiltins`
   *  offers a declared field only when the block LACKS it, while `rows` is built from `key::`
   *  properties alone — so a block whose tag declares `deadline` and which HAS a `DEADLINE:` line
   *  showed that deadline NOWHERE. `readField` found it (no offer) and `rows` had no line for it.
   *  A facet the block carries is a row, exactly as a property it carries is. O(built-ins + tags). */
  const facetRows = createMemo(() =>
    SEEDABLE_BUILTINS.flatMap((field) => {
      const value = fieldValueText(readField(props.id, field));
      if (!value) return [];
      const owner = tagSchemaBuiltins(tags()).find((builtin) => builtin.field === field)?.tag;
      return [{ field, value, owner: owner ?? null }];
    }));
  /** Clear a substrate field the block carries. `state`/`priority` go through the sheet's field
   *  write — the ONE path that knows how a marker and a priority are spelled. A plan date is a
   *  PLANNING line, so it is removed through the kernel's own planning edit, which keeps the
   *  spelling Logseq reads: `deadline::` would be a second spelling for one fact, and would leave
   *  Logseq with a plain property where it had a deadline. One guarded, undoable step. */
  const clearFacet = (field: SeedableBuiltin): void => {
    if (!writable()) { failed(); return; }
    if (field !== "scheduled" && field !== "deadline") {
      // `writeFieldVisibly`, never the silent `writeField`: a refused user-driven field write
      // must be shown (I-9), and this one is a control the person clicked.
      writeFieldVisibly(props.id, field, "");
      return;
    }
    const node = docNode(props.id);
    if (!node) return;
    const raw = editBlock(node.raw, formatForBlock(props.id), {
      kind: "planning",
      which: field === "deadline" ? "Deadline" : "Scheduled",
      value: null,
    });
    if (raw === node.raw) return;
    withUndoUnit(`prop:${field}`, [node.page], () => setRaw(props.id, raw));
  };
  /** Open the control for a declared built-in, or seed a property key into the add row. */
  const offer = (field: SeedableBuiltin, event: MouseEvent): void => {
    if (!writable()) { failed(); return; }
    if (field === "scheduled" || field === "deadline") {
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
      openDatePicker(props.id, field, rect.left, rect.bottom + 4, () => props.id);
      return;
    }
    cycleField(props.id, field);
  };
  /** Which tag DECLARES each key the block carries (ADR 0087: the first tag that declares a key
   *  owns it). Two tags may declare the same property — with different types — so a schema row
   *  says which tag it came from instead of leaving the person to guess. O(schema). */
  const tagOwnerOf = createMemo(() => new Map(tagSchemaFields(tags()).map((field) => [propertyKeyNorm(field.key), field.tag] as const)));
  /** The class's declared type per property key (ADR 0087's schema, read here as the
   *  block's own fields): the row SHOWS the type, and it is what chooses the row's
   *  control — a date gets a calendar and a clock, a checkbox gets a checkbox. */
  const fieldTypes = createMemo(() => new Map(tagSchemaFields(tags()).map((field) => [propertyKeyNorm(field.key), field.type] as const)));
  const typeOf = (key: string): FieldType | undefined => fieldTypes().get(propertyKeyNorm(key));
  /** A time row: the class declared it, or the value IS a whole ISO date/time — a block
   *  needs no schema for its timestamp to get a badge and a calendar-and-clock editor. */
  const isTime = (key: string, value?: string): boolean => {
    const type = typeOf(key);
    return type === "date" || type === "datetime" || (type === undefined && !!value && parseIsoDateLike(value) !== null);
  };
  const isCheckbox = (key: string): boolean => typeOf(key) === "checkbox";
  /** A date value IS a linked reference to its day (Logseq's model, ADR 0088): the row
   *  renders the app's own `PageRef`, so it carries the reference affordances the panel and
   *  the sheet give the same value. */
  const pickTime = (key: string, value: string, e: MouseEvent): void => {
    if (!writable()) { failed(); return; }
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const declared = typeOf(key);
    const fieldType = declared === "date" || declared === "datetime"
      ? declared
      : (parseIsoDateLike(value)?.time != null ? "datetime" : "date");
    openDatePicker(
      props.id,
      { field: `prop:${key}` as `prop:${string}`, fieldType },
      rect.left,
      rect.bottom + 4,
      () => props.id,
    );
  };
  const [tagsAt, setTagsAt] = createSignal<{ x: number; y: number } | null>(null);
  let tagRow: HTMLDivElement | undefined;
  const openTags = (): void => {
    const rect = tagRow?.getBoundingClientRect();
    setTagsAt({ x: rect?.left ?? 0, y: (rect?.bottom ?? 0) + 4 });
  };
  const failed = () => pushToast(msg("property-editor-could-not-save"), "error");
  const setView = (view: SheetView): void => {
    const node = docNode(props.id);
    if (!node || !writable()) { failed(); return; }
    withUndoUnit(`sheet:view:${view}`, [node.page], () => {
      setBlockProperty(props.id, "tine.view", view);
      if (view === "board" && !blockProperty(props.id, "tine.group-by")) setBlockProperty(props.id, "tine.group-by", "state");
    });
  };
  const write = (key: string, value: string): void => {
    if (!writable()) { failed(); return; }
    setBlockProperty(props.id, key, value);
  };
  const add = (): void => {
    const key = draftKey().trim();
    if (!key) return;
    write(key, draftValue().trim());
    setDraftKey("");
    setDraftValue("");
  };
  /** Removing a property is writing it away: `setBlockProperty(id, key, null)` drops
   *  the line (the same call a rename uses for the old key). */
  const remove = (key: string): void => {
    if (!writable()) { failed(); return; }
    setBlockProperty(props.id, key, null);
  };
  const isView = (key: string) => key.trim().toLowerCase() === "tine.view";
  const currentView = (value: string) => value.trim().toLowerCase();
  return (
    <div class="block-properties-panel" role="group" aria-label={t("block-properties-title")}>
      <div class="block-properties-head">
        <span class="block-properties-title">{t("block-properties-title")}</span>
        <button type="button" class="block-properties-close" aria-label={t("block-properties-close")} onClick={props.onClose}>✕</button>
      </div>
      {/* Tags first: they are what the block is, and the chips are the trigger for
          the tags editor (ADR 0087). */}
      <div class="block-properties-row block-properties-tags">
        <span class="block-properties-key">{t("tags-editor-label")}</span>
        <div class="block-properties-tag-chips" ref={tagRow} onClick={openTags}>
          <Show when={tags().length > 0} fallback={<span class="block-properties-tag-none">{t("tags-editor-none")}</span>}>
            <For each={tags()}>
              {(tag) => (
                <span class="tags-editor-chip" style={tagColorStyle(tag)}>
                  <span class="tags-editor-chip-text">{tag}</span>
                </span>
              )}
            </For>
          </Show>
        </div>
        <Show when={writable()}>
          <button
            type="button"
            class="block-properties-tags-add"
            aria-label={t("tags-editor-search")}
            onClick={openTags}
          >+</button>
        </Show>
      </div>
      {/* ADR 0095/0096: the block still SPELLS a tag in its sentence — the `#test` an older build
          appended to these very blocks. This moves it onto the block's OWN line, where these chips
          and the hidden `tags::` row are its home, in one guarded undoable step. It is here, beside
          the tags, rather than only in the block menu, because the sentence is what the person is
          looking at while editing and right-clicking inside the editor belongs to the platform. */}
      <Show when={writable() && inlineTagNames(props.id).length > 0}>
        <div class="block-properties-row block-properties-inline-tags">
          <button
            type="button"
            class="block-properties-inline-tags-action"
            onClick={() => { moveInlineTagsToProperty(props.id); }}
          >{t("context-menu-ui-move-inline-tags-to-property")}</button>
        </div>
      </Show>
      {/* The SUBSTRATE fields this record carries: its marker/state, its priority, its plan dates.
          They are facets, not property lines, so they used to show up nowhere here — the offer row
          below appears only for a field the block LACKS, and a `DEADLINE:` line is not a property
          row. Clicking runs that field's own control (the calendar-and-clock picker, the marker
          cycle); ✕ clears it. The row says which tag declares the field, like every other row. */}
      <For each={facetRows()}>
        {(row) => (
          <div class="block-properties-row block-properties-facet-row">
            <span class="block-properties-key">
              {fieldLabel(row.field)}
              <Show when={row.owner}>
                {(owner) => <span class="block-properties-key-tag" style={tagColorStyle(owner())}>{`#${owner()}`}</span>}
              </Show>
              <span class="block-properties-type">{render(builtinTypeLabel(row.field))}</span>
            </span>
            <Show
              when={row.field === "scheduled" || row.field === "deadline"}
              fallback={
                <button
                  type="button"
                  class="block-properties-facet"
                  aria-label={fieldLabel(row.field)}
                  onClick={(event) => offer(row.field, event)}
                >{row.value}</button>
              }
            >
              {/* A plan date NAMES a day, exactly as a date property does: the badge is a page
                  reference to it and the pencil opens the picker beside it. */}
              <span class="block-properties-time">
                <Show
                  when={journalTitleForDate(row.value)}
                  fallback={<span class="date-chip block-properties-time-value">{row.value}</span>}
                >
                  {(day) => (
                    <span class="date-chip block-properties-time-value">
                      <PageRef name={day()} alias={row.value} blockId={props.id} />
                    </span>
                  )}
                </Show>
                <button
                  type="button"
                  class="block-properties-edit-time"
                  aria-label={t("property-editor-value")}
                  onClick={(event) => offer(row.field, event)}
                >✎</button>
              </span>
            </Show>
            <button
              type="button"
              class="block-properties-remove"
              aria-label={`${t("block-properties-remove")}: ${fieldLabel(row.field)}`}
              onClick={() => clearFacet(row.field)}
            >✕</button>
          </div>
        )}
      </For>
      <For each={rows()}>
        {([key, value]) => (
          <div class="block-properties-row">
            <span class="block-properties-key">
              {key}
              {/* Which tag declares this row (ADR 0093): a class's own field, drawn in the
                  class's colour — the same chip the tags row above uses. A block can carry two
                  classes that declare the same property with different types, so the row says
                  whose it is instead of leaving the person to guess. */}
              <Show when={tagOwnerOf().get(propertyKeyNorm(key))}>
                {(owner) => <span class="block-properties-key-tag" style={tagColorStyle(owner())}>{`#${owner()}`}</span>}
              </Show>
              <Show when={typeOf(key)}>{(type) => <span class="block-properties-type">{render(fieldTypeLabel(type()))}</span>}</Show>
            </span>
            <Show
              when={isView(key)}
              fallback={
                <Show
                  when={isTime(key, value)}
                  fallback={
                    <Show
                      when={isCheckbox(key)}
                      fallback={
                        <input
                          class="property-editor-input block-properties-input"
                          value={value}
                          aria-label={key}
                          onChange={(e) => write(key, e.currentTarget.value)}
                        />
                      }
                    >
                      {/* A declared checkbox is a checkbox, not the word "true" in a text box. */}
                      <input
                        class="block-properties-checkbox"
                        type="checkbox"
                        aria-label={key}
                        checked={value.trim().toLowerCase() === "true"}
                        onChange={(e) => write(key, e.currentTarget.checked ? "true" : "false")}
                      />
                    </Show>
                  }
                >
                  {/* A date/datetime value NAMES a day: the badge IS a page reference to it
                      (the app's own `PageRef`: link colour, hover peek, modifiers), and the
                      pencil opens the calendar-and-clock picker beside it. */}
                  <span class="block-properties-time">
                    <Show
                      when={journalTitleForDate(value)}
                      fallback={<span class="date-chip block-properties-time-value">{value}</span>}
                    >
                      {(day) => (
                        <span class="date-chip block-properties-time-value">
                          <PageRef name={day()} alias={value} blockId={props.id} />
                        </span>
                      )}
                    </Show>
                    <button
                      type="button"
                      class="block-properties-edit-time"
                      aria-label={t("property-editor-value")}
                      onClick={(e) => pickTime(key, value, e)}
                    >✎</button>
                  </span>
                </Show>
              }
            >
              <select
                class="property-editor-input block-properties-select"
                aria-label={t("property-editor-choose-view")}
                value={currentView(value)}
                onChange={(e) => setView(e.currentTarget.value as SheetView)}
              >
                <For each={SHEET_VIEWS}>{(view) => <option value={view}>{viewLabel(view)}</option>}</For>
              </select>
            </Show>
            <button
              type="button"
              class="block-properties-remove"
              aria-label={`${t("block-properties-remove")}: ${key}`}
              onClick={() => remove(key)}
            >✕</button>
          </div>
        )}
      </For>
      {/* What the block's tags DECLARE and the block does not have yet — the class's own columns
          (ADR 0087) and the substrate's fields a class asks for, `deadline`, `state` (ADR 0093) —
          as ROWS, not chips: the class's shape is what the person came here to fill in, so it is
          laid out like the rows they already have (key, owner tag, declared type) with its value
          cell left EMPTY, edged the way an offer has always been edged. A declared start value
          (`tine.defaults::`) is that cell's hint, never a value: nothing here is in the file until
          the person types a property or picks a field. The add row below still takes a key no tag
          declares. */}
      <Show when={offered().length + offeredBuiltins().length > 0}>
        <div class="block-properties-row block-properties-from-tags">
          <span class="block-properties-key">{t("block-properties-from-tags")}</span>
        </div>
        <For each={offered()}>
          {(field) => (
            <div class="block-properties-row block-properties-declared">
              <span class="block-properties-key">
                {field.key}
                <span class="block-properties-key-tag" style={tagColorStyle(field.tag)}>{`#${field.tag}`}</span>
                <span class="block-properties-type">{render(fieldTypeLabel(field.type))}</span>
              </span>
              <input
                class="property-editor-input block-properties-input block-properties-declared-value"
                value=""
                placeholder={field.defaultValue ?? ""}
                aria-label={field.key}
                title={t("block-properties-add-tag-field", { field: field.key, tag: field.tag })}
                onChange={(e) => { const text = e.currentTarget.value; if (text.trim()) write(field.key, text); }}
              />
              <span />
            </div>
          )}
        </For>
        <For each={offeredBuiltins()}>
          {(field) => (
            <div class="block-properties-row block-properties-declared">
              <span class="block-properties-key">
                {fieldLabel(field.field)}
                <span class="block-properties-key-tag" style={tagColorStyle(field.tag)}>{`#${field.tag}`}</span>
                <span class="block-properties-type">{render(builtinTypeLabel(field.field))}</span>
              </span>
              {/* A built-in is not typed: the row carries the ONE control that field has everywhere
                  else (`offer` — the marker cycle, the date picker), showing the tag's declared start
                  value where it has one and a `+` where it has none. */}
              <button
                type="button"
                class="block-properties-facet block-properties-declared-value"
                title={t("block-properties-add-tag-field", { field: fieldLabel(field.field), tag: field.tag })}
                aria-label={fieldLabel(field.field)}
                onClick={(event) => offer(field.field, event)}
              >{field.defaultValue ?? "+"}</button>
              <span />
            </div>
          )}
        </For>
      </Show>
      <div class="block-properties-row block-properties-add">
        <input
          class="property-editor-input"
          list="block-property-keys"
          placeholder={t("property-editor-key")}
          aria-label={t("property-editor-key")}
          value={draftKey()}
          onInput={(e) => setDraftKey(e.currentTarget.value)}
        />
        <datalist id="block-property-keys">
          <For each={TINE_PROPERTY_KEYS}>{(key) => <option value={key} />}</For>
        </datalist>
        <input
          class="property-editor-input"
          placeholder={t("property-editor-value")}
          aria-label={t("property-editor-value")}
          value={draftValue()}
          onInput={(e) => setDraftValue(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
        />
        <button type="button" class="block-properties-add-button" aria-label={t("property-editor-value")} onClick={add}>+</button>
      </div>
      <Show when={tagsAt()} keyed>
        {(at) => (
          <TagsEditor
            id={props.id}
            x={at.x}
            y={at.y}
            tags={tags}
            onClose={() => setTagsAt(null)}
          />
        )}
      </Show>
    </div>
  );
}

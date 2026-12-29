// A tag page IS a database (ADR 0087), and its two most useful facts used to be invisible: that
// this is a special kind of page at all, and that the tag has properties of its own — its COLOUR
// above all — which the file keeps as ordinary page properties. This module says both, at the
// top, where a page's properties always live: the banner above the title, the tag's properties
// under it. It lives in its own module because Page.tsx is at its size ratchet
// (scripts/lib/og-enforcement.mjs, SIZE_LIMIT 1500).
//
// The colour is the tag's ONE property with a dedicated control (a swatch, the same palette the
// block colour menu uses), because a tag's colour is read by every surface a tag appears on
// (tagColors.ts is the one reader). Every other property edits as a text row, written with
// `setPageProperty` — the guarded page save, never a raw write — and validated with the SAME
// policy the properties panel applies (`isEditablePropertyKey`, `FORM_MANAGED`, the
// `page-prose-key-*` messages), so the two surfaces cannot admit different keys.
import { For, Show, createMemo, createSignal, type JSX } from "solid-js";
import { render, t } from "../i18n";
import { graphMeta } from "../graphSession";
import { pageByName, pageWritable, readPageProperties, readPageProperty, setPageProperty } from "../document";
import { blockRegions } from "../render/parse";
import { FORM_MANAGED, hides, isEditablePropertyKey } from "../editor/properties";
import { BLOCK_COLOR_NAMES, BLOCK_COLOR_SWATCH } from "../blockColors";
import { tagColorStyleOfPage } from "../tagColors";
import { tagRef } from "../tags";
import { isRenderHiddenPageProp } from "../render/block";
import { isRecordKey } from "../render/recordKeys";
import { tagDefaultKey } from "../tagSchema";
import { addTagColumn, removeTagColumn, setTagColumnDefault, setTagColumnType, tagColumnDefaults, tagColumns } from "../sheet/tagSchemaWrites";
import { isEnumFieldType } from "../sheet/cellPresentation";
import { SHEET_BUILTIN_FIELDS, builtinTypeLabel, fieldTypeLabel, isSheetBuiltinField, type FieldSpec, type FieldType } from "../sheet/config";
import { fieldLabel, type FieldId } from "../sheet/fields";
import { TagFieldType, enumChoices, tagFieldToken } from "./TagPageColumns";
import { DialogActions } from "./DialogActions";

/** The tag's colour property, on the tag's own page (ADR 0087). */
const COLOR_KEY = "color";

/** Page properties whose OWN editors are elsewhere on this page, so a text row here would be a
 *  second editor that can disagree with the first: the column editor above the table writes the
 *  schema (`tine.fields` — a column is `key=type`) and the starting values (`tine.defaults` — what
 *  a field is set to when the tag is added, ADR 0093), and the title bar's Table toggle writes
 *  `tine.tag-table`. One property, one editor. */
const OWNED_ELSEWHERE = new Set(["tine.fields", "tine.defaults", "tine.tag-table"]);

/** This loaded page's own property lines — the properties the managed-key policy reads, the same
 *  shape the properties panel passes it. Missing/unloaded page → []. O(pre-block). */
function ownPropertiesOf(pageName: string): [string, string][] {
  const page = pageByName(pageName);
  if (!page) return [];
  return blockRegions(page.preBlock ?? "", page.format).properties
    .filter((entry) => entry.primary)
    .map((entry): [string, string] => [entry.key, entry.value]);
}

/** Whether a tag page's own editor offers `key` — as the colour row or as a text row. Page.tsx
 *  keeps its read-only header rows for exactly the keys this answers false for, so one property
 *  is never offered by two surfaces at once, and a key with its OWN surface keeps the header row
 *  it always had. The managed-key answer is the properties panel's policy (`FORM_MANAGED`), never
 *  a second list: a key Tine manages (`tine.*`, `id`, `collapsed`) is not typed here, and neither
 *  is a record stamp (ADR 0088). The policy reads no property list, so this is O(1) — it runs once
 *  per property of every rendered page header. */
export function tagPageShowsProperty(key: string): boolean {
  const lower = key.toLowerCase();
  if (lower === COLOR_KEY) return true;
  if (isRecordKey(key)) return false;
  if (OWNED_ELSEWHERE.has(lower)) return false;
  return !hides(FORM_MANAGED, lower, []);
}

/** The strip at the top of a tag page: what kind of page this is, and which tag it is — in the
 *  tag's own colour, so the page and the `#tag` that reaches it read as one thing. O(1). */
export function TagPageBanner(props: { pageName: string }): JSX.Element {
  const ref = () => tagRef(props.pageName);
  return (
    <div class="tag-page-banner">
      <span class="tag-page-badge">{t("tag-page-badge")}</span>
      <span class="tag-page-banner-tag tag-page-ref" style={tagColorStyleOfPage(props.pageName)}>{ref()}</span>
      <span class="tag-page-banner-hint">{t("tag-page-banner-hint", { tag: ref() })}</span>
    </div>
  );
}

/** The tag's own properties, editable under the title: the colour first (the one property every
 *  tag has an answer to, and the one other surfaces read), then everything else the page
 *  declares, then an add row. Reads the store; every write is `setPageProperty`. O(properties). */
export function TagPageProperties(props: { pageName: string }): JSX.Element {
  const [adding, setAdding] = createSignal(false);
  const [key, setKey] = createSignal("");
  const [value, setValue] = createSignal("");
  const [fieldType, setFieldType] = createSignal<string>("property");
  const [members, setMembers] = createSignal("");
  const writable = () => pageWritable(props.pageName);
  const color = () => (readPageProperty(props.pageName, COLOR_KEY) ?? "").trim();
  const ownProperties = () => ownPropertiesOf(props.pageName);
  /** The tag's CLASS (ADR 0087): its declared columns, then EVERY builtin column the substrate
   *  offers and the schema does not declare yet. A builtin is a column like any other — `deadline`
   *  is one whether or not a single record carries a value, and not every block has a deadline —
   *  so an invisible one would be a column nobody can use. Declared order first (the order the
   *  table shows), then the rest of the substrate's set. */
  const fields = () => {
    const declared = tagColumns(props.pageName);
    const taken = new Set(declared.map((spec) => spec.field));
    return [
      ...declared,
      ...SHEET_BUILTIN_FIELDS.filter((name) => !taken.has(name as FieldId))
        .map((name): FieldSpec => ({ field: name as FieldId, type: "builtin" })),
    ];
  };
  /** Whether this column is one the SCHEMA declares — only a declaration can be removed here; an
   *  undeclared builtin is the substrate's, and always available. */
  const declaredField = (field: FieldId) => tagColumns(props.pageName).some((spec) => spec.field === field);
  /** The key this field's starting value is stored under, or null when it takes none (`page`,
   *  `tags`) — the ONE rule (`tagSchema.ts`), shared with the writer. */
  const defaultKeyFor = (field: FieldId): string | null => tagDefaultKey(field);
  /** The text rows: every page property the tag editor offers, minus the colour (the swatch row
   *  owns it) and minus anything the graph hides from page properties. */
  const rows = () => readPageProperties(props.pageName).filter(([name]) =>
    name.toLowerCase() !== COLOR_KEY
    && tagPageShowsProperty(name)
    && !isRenderHiddenPageProp(name, graphMeta()?.block_hidden_properties));
  /** Why this key cannot be added, or null. The properties panel's policy, verbatim. */
  const refusalFor = (next: string): string | null => {
    if (!isEditablePropertyKey(next)) return t("page-prose-key-grammar");
    if (readPageProperty(props.pageName, next) !== null) return t("page-prose-key-exists", { key: next });
    if (hides(FORM_MANAGED, next.toLowerCase(), ownProperties())) return t("page-prose-key-managed", { key: next });
    return null;
  };
  /** True while this add row declares a plain PAGE property (`icon`, `owner`) rather than a field
   *  of the tag's class. A class field IS a column of the tag's table — the same declaration the
   *  column editor writes — so it carries a TYPE, which is what the type control is for: a tag's
   *  "add a property" must offer what "add a column" offers, the choice type included. */
  const plain = () => fieldType() === "property";
  /** The type a class field would be declared with, or null while it is not yet a type (a Choice
   *  with no members: the schema parser admits an enum only with at least one value). */
  const declaredType = (): FieldType | null => {
    if (plain()) return null;
    if (fieldType() !== "enum") return fieldType() as FieldType;
    const values = enumChoices(members());
    return values.length ? { enum: values } : null;
  };
  /** Why the key being typed cannot be added, or null. Computed while typing — before Add — so
   *  the reason is never a surprise and the confirming action is simply unavailable. */
  const refusal = createMemo(() => {
    const next = key().trim();
    if (!next) return null;
    // A class field that the tag already declares: its column is in the list above the table.
    if (!plain() && tagColumns(props.pageName).some((spec) => spec.field.toLowerCase() === `prop:${next.toLowerCase()}`))
      return t("page-prose-key-exists", { key: next });
    return refusalFor(next);
  });
  const submit = () => {
    const next = key().trim();
    const type = declaredType();
    if (refusal() || (!plain() && !type)) return;
    // A typed property is a field of the tag's CLASS: written by the one schema writer, and with
    // no value — a schema describes what is there, it never creates (ADR 0085). The values live on
    // the records, never on the tag page.
    if (plain()) setPageProperty(props.pageName, next, value());
    else addTagColumn(props.pageName, next, type!);
    setKey("");
    setValue("");
    setMembers("");
    setFieldType("property");
    setAdding(false);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") submit();
    else if (event.key === "Escape") setAdding(false);
  };
  return (
    <div class="tag-page-properties">
      <div class="tag-page-properties-head">
        <span class="tag-page-properties-title">{t("tag-page-properties-title")}</span>
        <Show when={!writable()}>
          <span class="tag-page-readonly">{t("page-props-read-only", { kind: "page" })}</span>
        </Show>
      </div>
      {/* The colour leads: it is the property every reader of this tag looks at. */}
      <div class="tag-page-prop-row tag-page-color-row">
        <span class="tag-page-prop-key">{t("tag-page-color-label")}</span>
        <span class="tag-page-swatches" role="group" aria-label={t("tag-page-color-label")}>
          <button
            type="button"
            class="tag-page-swatch tag-page-swatch-none"
            classList={{ selected: !color() }}
            title={t("tag-page-color-none")}
            aria-label={t("tag-page-color-none")}
            aria-pressed={!color()}
            disabled={!writable()}
            onClick={() => setPageProperty(props.pageName, COLOR_KEY, null)}
          >
            ✕
          </button>
          <For each={BLOCK_COLOR_NAMES}>
            {(name) => (
              <button
                type="button"
                class="tag-page-swatch"
                classList={{ selected: color().toLowerCase() === name }}
                title={name}
                aria-label={name}
                aria-pressed={color().toLowerCase() === name}
                style={{ background: BLOCK_COLOR_SWATCH[name] }}
                disabled={!writable()}
                onClick={() => setPageProperty(props.pageName, COLOR_KEY, name)}
              />
            )}
          </For>
        </span>
        <span class="tag-page-color-value">{color() || t("tag-page-color-none")}</span>
      </div>
      {/* Every column of the tag, each with its TYPE from the one list — the same declaration the
          column editor above the table writes, listed where the tag's properties live. A tag's
          property IS a typed column of its table, so the type is never invisible. */}
      <For each={fields()}>
        {(spec) => {
          const type = spec.type;
          const choiceList = isEnumFieldType(type) ? type.enum.join(", ") : "";
          return (
            <div
              class="tag-page-prop-row tag-page-field-row"
              classList={{
                // The substrate's own fields are LISTED on every tag page (a column its table can
                // show either way), so a row is marked as the substrate's — and, while the tag does
                // not declare it, marked again as merely listed. The styles say it in colour and in
                // the dashed edge an offer wears everywhere else; nothing here may read as a
                // property THIS tag declares.
                "tag-page-field-builtin": isSheetBuiltinField(spec.field),
                "tag-page-field-undeclared": !declaredField(spec.field as FieldId),
              }}
            >
              <span class="tag-page-prop-key">{fieldLabel(spec.field)}</span>
              <Show
                when={isSheetBuiltinField(spec.field)}
                fallback={
                  <Show when={writable()} fallback={<span class="tag-page-prop-type">{render(fieldTypeLabel(type))}</span>}>
                    <TagFieldType
                      value={tagFieldToken(type)}
                      includeChoice={isEnumFieldType(type)}
                      onPick={(value) => {
                        // "choice" is offered only when the field already is one: converting needs a
                        // place to type members, and `key=enum:` with none is not a type.
                        if (value === "enum") return;
                        setTagColumnType(props.pageName, spec.field as FieldId, value as FieldType);
                      }}
                    />
                    <Show when={isEnumFieldType(type)}>
                      <input
                        class="tag-page-name"
                        placeholder={t("tag-page-columns-choices")}
                        aria-label={t("tag-page-columns-choices")}
                        value={choiceList}
                        onChange={(event) => {
                          const values = enumChoices(event.currentTarget.value);
                          if (values.length) setTagColumnType(props.pageName, spec.field as FieldId, { enum: values });
                        }}
                      />
                    </Show>
                  </Show>
                }
              >
                {/* A builtin column's type is the substrate's: shown — what it IS — never
                    redeclared. */}
                <span class="tag-page-prop-type">{render(builtinTypeLabel(spec.field))}</span>
              </Show>
              {/* What this field STARTS at when the tag is added to a block (ADR 0093). The tag page is
                  where a class says what its records begin with, and this is the ONE editor for it. A
                  blank declares no starting value: the field is then OFFERED on the record instead of
                  written (an empty value removes a property line, and a blank marker or plan means
                  nothing at all). */}
              <Show when={writable() && declaredField(spec.field as FieldId) && defaultKeyFor(spec.field) !== null}>
                <input
                  class="tag-page-prop-input tag-page-default"
                  placeholder={t("tag-page-columns-default")}
                  aria-label={t("tag-page-columns-default")}
                  value={tagColumnDefaults(props.pageName).get(defaultKeyFor(spec.field)!) ?? ""}
                  onChange={(event) => setTagColumnDefault(props.pageName, defaultKeyFor(spec.field)!, event.currentTarget.value)}
                />
              </Show>
              <Show when={writable() && declaredField(spec.field as FieldId)}>
                <button
                  type="button"
                  class="tag-page-remove"
                  title={t("tag-page-columns-remove")}
                  aria-label={t("tag-page-columns-remove")}
                  onClick={() => removeTagColumn(props.pageName, spec.field as FieldId)}
                >✕</button>
              </Show>
              {/* The substrate's own fields are listed on EVERY tag page (a column a table can show
                  whether or not a record has a value — "not every block has a deadline"), so the row
                  being here does NOT mean the tag declares it: until it does, a record of this tag is
                  never OFFERED that field. This is that one click, and it is the same write the column
                  editor makes — so the confusion cannot survive the row. */}
              <Show when={writable() && !declaredField(spec.field as FieldId)}>
                <button
                  type="button"
                  class="tag-page-declare"
                  title={t("tag-page-columns-declare", { field: fieldLabel(spec.field) })}
                  aria-label={t("tag-page-columns-declare", { field: fieldLabel(spec.field) })}
                  onClick={() => addTagColumn(props.pageName, spec.field, "builtin")}
                >+</button>
              </Show>
            </div>
          );
        }}
      </For>
      <For each={rows()}>
        {([name, current]) => (
          <div class="tag-page-prop-row">
            <span class="tag-page-prop-key">{name}</span>
            <input
              class="tag-page-prop-input"
              value={current}
              disabled={!writable()}
              aria-label={name}
              onChange={(event) => setPageProperty(props.pageName, name, event.currentTarget.value)}
            />
            <button
              type="button"
              class="tag-page-remove"
              title={t("page-props-remove", { key: name })}
              aria-label={t("page-props-remove", { key: name })}
              disabled={!writable()}
              onClick={() => setPageProperty(props.pageName, name, null)}
            >
              ✕
            </button>
          </div>
        )}
      </For>
      <Show when={writable()}>
        <Show
          when={adding()}
          fallback={
            <button type="button" class="tag-page-action" onClick={() => setAdding(true)}>
              {t("page-props-add-a-property")}
            </button>
          }
        >
          <div class="tag-page-prop-add">
            <input
              class="tag-page-name"
              placeholder={t("page-props-key")}
              aria-label={t("page-props-key")}
              value={key()}
              onInput={(event) => setKey(event.currentTarget.value)}
              onKeyDown={onKeyDown}
            />
            <TagFieldType value={fieldType()} includeChoice includePlain onPick={setFieldType} />
            <Show when={plain()}>
              <input
                class="tag-page-name"
                placeholder={t("page-props-value")}
                aria-label={t("page-props-value")}
                value={value()}
                onInput={(event) => setValue(event.currentTarget.value)}
                onKeyDown={onKeyDown}
              />
            </Show>
            <Show when={fieldType() === "enum"}>
              {/* The choices are the AUTHOR's: with none typed there is no type yet, so Add waits
                  — an `enum:` with no values is not a type the schema admits. */}
              <input
                class="tag-page-name"
                placeholder={t("tag-page-columns-choices")}
                aria-label={t("tag-page-columns-choices")}
                value={members()}
                onInput={(event) => setMembers(event.currentTarget.value)}
                onKeyDown={onKeyDown}
              />
            </Show>
            {/* The app's ONE action row (D-20261018-UI1) owns the Cancel/confirm order. */}
            <DialogActions
              cancel={
                <button type="button" class="tag-page-action" onClick={() => setAdding(false)}>
                  {t("tag-page-properties-cancel")}
                </button>
              }
              primary={
                <button type="button" class="tag-page-confirm" disabled={!key().trim() || !!refusal() || (!plain() && !declaredType())} onClick={submit}>
                  {t("page-props-add")}
                </button>
              }
            />
          </div>
          <Show when={refusal()}>{(why) => <div class="tag-page-prop-refusal" role="alert">{why()}</div>}</Show>
        </Show>
      </Show>
    </div>
  );
}


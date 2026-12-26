import { For, Show, createSignal, type JSX } from "solid-js";
import { render, t } from "../i18n";
import { DialogActions } from "./DialogActions";
import { builtinTypeLabel, isSheetBuiltinField, SCHEMA_PROP_TYPES, fieldTypeLabel, type FieldType } from "../sheet/config";
import { isEnumFieldType } from "../sheet/cellPresentation";
import { addTagColumn, removeTagColumn, setTagColumnType, tagColumns, tagColumnsWritable } from "../sheet/tagSchemaWrites";
import { fieldLabel, type FieldId } from "../sheet/fields";
import { tagColorStyleOfPage } from "../tagColors";
import { tagRef } from "../tags";

/** The type token a select shows for a field: an enum is one token (`enum` → "choice"). ONE rule
 *  for the column editor and the tag's properties editor, so a type cannot read differently in the
 *  two places that declare it. */
export function tagFieldToken(value: FieldType): string {
  return isEnumFieldType(value) ? "enum" : String(value);
}

/** An enum's members, as the author typed them. An enum with no members is not a type — the schema
 *  parser admits one only when it has at least one value (`sheet/config.ts`) — so the tag surfaces
 *  never invent members: the confirming action waits for a real choice list. ONE rule, shared by
 *  the column editor and the tag's properties editor. */
export function enumChoices(value: string): string[] {
  return value.split(",").map((part) => part.trim()).filter(Boolean);
}

/** The type control every tag surface shares — the column editor above the table, and the tag's
 *  own properties editor under the title: the schema's fixed types, plus `Choice` wherever the
 *  caller can type its members. ONE list, because a column and a field are the same declaration
 *  (`tine.fields::`), and the tag page's "add a property" must offer what "add a column" offers.
 *  A `key=enum:` with no members is not a type, so `Choice` is offered where members can be typed
 *  (and kept where the column already is one). */
export function TagFieldType(props: { value: string; includeChoice: boolean; includePlain?: boolean; onPick: (token: string) => void }): JSX.Element {
  return (
    <select class="tag-page-type" value={props.value} onChange={(e) => props.onPick(e.currentTarget.value)}>
      {/* A plain page property is what a tag's OWN row adds (`color` is the first such row). The
          types under it declare a field of the tag's CLASS — i.e. a column of its table. */}
      <Show when={props.includePlain}>
        <option value="property">{t("tag-page-properties-plain")}</option>
      </Show>
      <For each={SCHEMA_PROP_TYPES}>{(option) => <option value={option}>{render(fieldTypeLabel(option))}</option>}</For>
      <Show when={props.includeChoice || props.value === "enum"}>
        <option value="enum">{render(fieldTypeLabel({ enum: [] }))}</option>
      </Show>
    </select>
  );
}

/** A tag page's own column editor (ADR 0087). A tag page IS a database, so what the page is
 *  (its markers) and what its columns ARE (their fixed types) must be VISIBLE — never hidden
 *  behind discovering a right-click menu. Adding a column and changing a type happen here;
 *  every write goes through `sheet/tagSchemaWrites`, so the in-table ⋮ menu and this editor
 *  share one path and cannot drift. Columns are `key=type`, and the types are the fixed set
 *  the schema parser admits (`SCHEMA_PROP_TYPES`) — one place to extend later. O(columns). */
export function TagPageColumns(props: { pageName: string; rows: number }): JSX.Element {
  const [adding, setAdding] = createSignal(false);
  const [listing, setListing] = createSignal(false);
  const [name, setName] = createSignal("");
  const [type, setType] = createSignal<string>("text");
  const [members, setMembers] = createSignal("");

  /** Every column the page declares, builtin ones included: `tine.fields:: …;deadline` IS a column
   *  (the substrate's, with the substrate's type), so the editor lists it instead of hiding it. */
  const columns = () => tagColumns(props.pageName);
  const writable = () => tagColumnsWritable(props.pageName);
  const token = tagFieldToken;
  const choices = enumChoices;
  /** The type the add form would write, or null while it is not yet a type (an empty enum). */
  const addType = (): FieldType | null => {
    if (type() !== "enum") return type() as FieldType;
    const values = choices(members());
    return values.length ? { enum: values } : null;
  };
  const submit = () => {
    const value = addType();
    if (!value || !addTagColumn(props.pageName, name(), value)) return;
    setName("");
    setMembers("");
    setType("text");
    setAdding(false);
  };
  const typeOptions = (selected: string, includeChoice: boolean, onPick: (token: string) => void) => (
    <TagFieldType value={selected} includeChoice={includeChoice} onPick={onPick} />
  );

  return (
    <div class="tag-page-columns">
      <div class="tag-page-markers">
        <span class="tag-page-ref" style={tagColorStyleOfPage(props.pageName)}>{tagRef(props.pageName)}</span>
        <span class="tag-page-marker">{t("tag-page-columns-rows", { count: props.rows })}</span>
        <span class="tag-page-marker">{t("tag-page-columns-count", { count: columns().length })}</span>
        <span class="tag-page-marker tag-page-schema" classList={{ declared: columns().length > 0 }}>
          {columns().length > 0 ? t("tag-page-columns-declared") : t("tag-page-columns-undeclared")}
        </span>
      </div>
      <div class="tag-page-column-actions">
        <Show when={writable()} fallback={<span class="tag-page-readonly">{t("tag-page-columns-readonly")}</span>}>
          <button type="button" class="tag-page-action" onClick={() => { setAdding((open) => !open); setListing(false); }}>
            {t("tag-page-columns-add")}
          </button>
          <button
            type="button"
            class="tag-page-action"
            classList={{ active: listing() }}
            onClick={() => { setListing((open) => !open); setAdding(false); }}
          >{t("tag-page-columns-list")}</button>
        </Show>
      </div>
      <Show when={adding()}>
        <div class="tag-page-add-form">
          <input
            class="tag-page-name"
            placeholder={t("tag-page-columns-name")}
            value={name()}
            onInput={(e) => setName(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
              else if (e.key === "Escape") setAdding(false);
            }}
          />
          {typeOptions(type(), true, setType)}
          <Show when={type() === "enum"}>
            <input
              class="tag-page-name"
              placeholder={t("tag-page-columns-choices")}
              aria-label={t("tag-page-columns-choices")}
              value={members()}
              onInput={(e) => setMembers(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
                else if (e.key === "Escape") setAdding(false);
              }}
            />
          </Show>
          {/* The Add/Cancel pair is the app's ONE action row (D-20261018-UI1): the primitive
              owns the order (Cancel then the confirming action), so this form cannot drift. */}
          <DialogActions
            cancel={
              <button type="button" class="tag-page-action" onClick={() => setAdding(false)}>
                {t("tag-page-columns-cancel")}
              </button>
            }
            primary={
              <button type="button" class="tag-page-confirm" disabled={!name().trim() || !addType()} onClick={submit}>
                {t("tag-page-columns-confirm")}
              </button>
            }
          />
        </div>
      </Show>
      <Show when={listing()}>
        <div class="tag-page-column-list">
          <Show when={columns().length > 0} fallback={<div class="tag-page-column-empty">{t("tag-page-columns-empty")}</div>}>
            <For each={columns()}>
              {(spec) => {
                const type = spec.type;
                const choiceList = isEnumFieldType(type) ? type.enum.join(", ") : "";
                return (
                <div class="tag-page-column-row">
                  <span class="tag-page-column-name">{fieldLabel(spec.field)}</span>
                  <Show
                    when={isSheetBuiltinField(spec.field)}
                    fallback={<>
                      {typeOptions(token(type), isEnumFieldType(type), (value) => {
                        // "Choice" is in the list only when the column already is one, so this never
                        // has to invent members; every other token is a real type change.
                        if (value === "enum") return;
                        setTagColumnType(props.pageName, spec.field as FieldId, value as FieldType);
                      })}
                      <Show when={isEnumFieldType(type)}>
                        {/* A choice column shows its choices and they stay editable. An enum with no
                            members is not a type, so an emptied list is refused, never written. */}
                        <input
                          class="tag-page-name"
                          placeholder={t("tag-page-columns-choices")}
                          aria-label={t("tag-page-columns-choices")}
                          value={choiceList}
                          onChange={(e) => {
                            const values = choices(e.currentTarget.value);
                            if (values.length) setTagColumnType(props.pageName, spec.field as FieldId, { enum: values });
                          }}
                        />
                      </Show>
                    </>}
                  >
                    {/* A builtin column's type is the substrate's: shown — what it IS — never
                        redeclared. */}
                    <span class="tag-page-prop-type">{render(builtinTypeLabel(spec.field))}</span>
                  </Show>
                  <button
                    type="button"
                    class="tag-page-remove"
                    title={t("tag-page-columns-remove")}
                    aria-label={t("tag-page-columns-remove")}
                    onClick={() => removeTagColumn(props.pageName, spec.field as FieldId)}
                  >✕</button>
                </div>
                );
              }}
            </For>
          </Show>
        </div>
      </Show>
    </div>
  );
}

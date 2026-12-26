// The ONE writer for a tag page's `tine.fields::` schema (ADR 0087) — the columns its
// tagged blocks are shown with, and their fixed types (`SCHEMA_PROP_TYPES`) — and for the
// `tine.defaults::` values those columns START at when the tag is added to a block (ADR 0093).
// A tag page's table reads this schema for its declared columns; the visible column editor and
// any later surface write it HERE, so a column's name, type, order and starting value have a
// single owner (the in-table ⋮ menu reaches these writes through the table's own home; this
// module is the PAGE home, which `TagPageColumns`/`TagPageProperties` edit).
//
// The schema is the same `key=type;…` property `parseFields`/`serializeFields` own. One
// undo unit per change. An entry the parser cannot admit is dropped, exactly as the
// in-table schema writer does (a value the schema cannot round-trip is not silently kept).
import { pageByName, readPageProperty, setPageProperty, withUndoUnit } from "../document";
import { SCHEMA_FIELDS_PROP, TAG_DEFAULTS_PROP, parseTagDefaults, serializeTagDefaults, tagDefaultKey } from "../tagSchema";
import { parseFields, serializeFields, isSheetBuiltinField, type FieldSpec, type FieldType } from "./config";
import type { FieldId } from "./fields";

/** The columns a tag page declares now, in schema order. O(value bytes). */
export function tagColumns(pageName: string): readonly FieldSpec[] {
  return parseFields(readPageProperty(pageName, SCHEMA_FIELDS_PROP)?.trim() ?? "");
}

/** The value each declared field STARTS at when this tag is added to a block
 *  (`tine.defaults:: name=value;…`, ADR 0093), keyed by the normalized (lowercased) property
 *  name — the same normalization the rest of the property code uses, so a default is found
 *  whatever case the file spells it in. O(value bytes). */
export function tagColumnDefaults(pageName: string): ReadonlyMap<string, string> {
  return parseTagDefaults(readPageProperty(pageName, TAG_DEFAULTS_PROP)?.trim() ?? "");
}

/** Write the whole defaults line as ONE undo unit. No entries clears the property, exactly as an
 *  empty schema clears `tine.fields::` — a tag that starts nothing declares nothing. */
function writeTagDefaults(pageName: string, defaults: ReadonlyMap<string, string>): void {
  const value = serializeTagDefaults(defaults);
  withUndoUnit("tag-page:defaults", [pageName], () => setPageProperty(pageName, TAG_DEFAULTS_PROP, value || null));
}

/** Set — or clear, with null or a blank value — the value a DECLARED field STARTS at when this tag
 *  is added to a block (ADR 0093). Only a declared field takes one: the tag page's own row offers the
 *  substrate's four seedable fields (`deadline`, `state`, `priority`, `scheduled`) with the one click
 *  that declares them, and a default for a field the class does not declare could never be applied to
 *  a record. `page` and `tags` never take one — nothing a starting value could mean for them. False
 *  when nothing was written. One undo unit. */
export function setTagColumnDefault(pageName: string, name: string, value: string | null): boolean {
  if (!tagColumnsWritable(pageName)) return false;
  const norm = name.trim().toLowerCase();
  const declared = tagColumns(pageName).some((spec) => tagDefaultKey(spec.field) === norm);
  if (!declared) return false;
  const next = new Map(tagColumnDefaults(pageName));
  const text = value?.trim() ?? "";
  if (text) next.set(norm, text);
  else next.delete(norm);
  writeTagDefaults(pageName, next);
  return true;
}

/** Whether the tag page's schema may be written: the page is loaded and not read-only. */
export function tagColumnsWritable(pageName: string): boolean {
  const page = pageByName(pageName);
  return !!page && !page.readOnly;
}

/** Write the whole schema as ONE undo unit. An empty schema clears the property, so a page
 *  with no columns left declares nothing (and stops reading as a database by accident). */
function writeTagColumns(pageName: string, specs: readonly FieldSpec[]): void {
  const value = serializeFields(specs);
  withUndoUnit("tag-page:columns", [pageName], () => setPageProperty(pageName, SCHEMA_FIELDS_PROP, value || null));
}

/** Add a column, or retype the one already carrying that name (case-insensitive), keeping
 *  its position. False when nothing was written (blank name, read-only page). */
export function addTagColumn(pageName: string, name: string, type: FieldType): boolean {
  const key = name.trim();
  if (!key || !tagColumnsWritable(pageName)) return false;
  // A BUILTIN column — state, priority, scheduled, DEADLINE, tags, page — is declared by its BARE
  // name: `parseFields` admits a builtin only when the entry IS the name, so `deadline` here must
  // not become `prop:deadline=…`, which the parser drops and the column then silently never
  // appears. The substrate owns a builtin's type, so no type is written for one.
  const builtin = key.toLowerCase();
  const spec: FieldSpec = isSheetBuiltinField(builtin)
    ? { field: builtin as FieldId, type: "builtin" }
    : { field: `prop:${key}`, type };
  const specs = [...tagColumns(pageName)];
  const at = specs.findIndex((existing) => existing.field.toLowerCase() === spec.field.toLowerCase());
  if (at >= 0) specs[at] = { field: specs[at].field, type: spec.type };
  else specs.push(spec);
  writeTagColumns(pageName, specs);
  return true;
}

/** Change one DECLARED column's type. False when the column is not declared here. */
export function setTagColumnType(pageName: string, field: FieldId, type: FieldType): boolean {
  if (!tagColumnsWritable(pageName)) return false;
  const specs = tagColumns(pageName);
  if (!specs.some((spec) => spec.field === field)) return false;
  writeTagColumns(pageName, specs.map((spec) => (spec.field === field ? { field: spec.field, type } : spec)));
  return true;
}

/** Remove a declared column. The rows' data is untouched — only the declaration goes, so the
 *  value stays on the block and a re-added column shows it again. The column's STARTING VALUE
 *  goes with it (a default for a field the tag no longer declares could never be applied), in
 *  the same undo unit. */
export function removeTagColumn(pageName: string, field: FieldId): boolean {
  if (!tagColumnsWritable(pageName)) return false;
  const specs = tagColumns(pageName);
  if (!specs.some((spec) => spec.field === field)) return false;
  withUndoUnit("tag-page:columns", [pageName], () => {
    writeTagColumns(pageName, specs.filter((spec) => spec.field !== field));
    const key = tagDefaultKey(field);
    if (!key) return;
    const defaults = new Map(tagColumnDefaults(pageName));
    if (defaults.delete(key)) writeTagDefaults(pageName, defaults);
  });
  return true;
}

import { facetsOf } from "../render/facets";
import type { Format } from "../render/ast";
import { msg, type UiText } from "../i18n";
import { decodeAggregateSegment, isAggregateFn, type AggregateFn } from "./aggregate";
import type { FieldId } from "./fields";
import { decodeFormulaExpr } from "./formula";

export type SheetView = "table" | "grid" | "board" | "map";
/** The scalar types a column may declare. */
export type PropType = (typeof SCHEMA_PROP_TYPES)[number];
/** A column that SHOWS a property of the record its value points at (ADR 0099): the schema spells
 *  it `<type>:<property>`, and the value is that record's own — `expense=number:amount` is a number
 *  read from the `amount` of the expense the cell names. The wrapper says where a value comes from,
 *  never what it looks like, so the SHOWN value presents as `shows`. */
export interface ShowsPropertyType {
  readonly shows: PropType;
  readonly property: string;
}
export type FieldType = PropType | { enum: readonly string[] } | ShowsPropertyType | "builtin";
export interface FieldSpec {
  field: FieldId;
  type: FieldType;
}

/** Is this the type of a column that shows a property of the record it points at? */
export function isShowsProperty(type: FieldType | undefined): type is ShowsPropertyType {
  return typeof type === "object" && type !== null && "shows" in type;
}

/** The type a cell PRESENTS as: the declared type, or — for a column that shows a property of the
 *  record its value points at — the type it declared that property to have. One answer for the
 *  cell renderer and the footer, so a `number:amount` column reads as the number it shows. */
export function scalarFieldType(type: FieldType | undefined): FieldType | undefined {
  return isShowsProperty(type) ? type.shows : type;
}

export interface SheetConfig {
  view: SheetView | null;
  groupBy: string | null;
  header: boolean;
  colWidths: ReadonlyMap<number, number>;
  colAggregates: ReadonlyMap<string, AggregateFn>;
  fields: readonly FieldSpec[];
  filter: string | null;
  /** The page whose blocks form the vocabulary a `ref` column picks from and
   *  displays paths from (`tine.vocabulary::`, ADR 0086). Null = unset. */
  vocabulary: string | null;
  /** `tine.fit:: true` — this view stays inside the block's own column instead of
   *  bleeding into the pane's free space (SheetContainer's breakout). A table that
   *  belongs under the block it describes says so; the default is unchanged. */
  fit: boolean;
}

const VIEWS = new Set<SheetView>(["table", "grid", "board", "map"]);
/** The view kinds in menu order (the same set the parser accepts), for the
 *  property editor's `tine.view` dropdown. Derived from VIEWS so the list and
 *  the accepted values can never drift apart. */
export const SHEET_VIEWS: readonly SheetView[] = [...VIEWS];
export const TABLE_COLUMN_MAX_WIDTH = 1600;
const TABLE_COLUMN_MIN_WIDTH = 64;
const TABLE_COLUMN_WIDTH_LIMIT = 256;
const TABLE_COLUMN_KEY_LIMIT = 512;
const tableColumnKeyValid = (key: string) => key.length > 0 && key.length <= TABLE_COLUMN_KEY_LIMIT && !/[\0-\x1f\x7f]/.test(key);

/** Parse identity-keyed table widths from `tine.table-widths`; invalid entries
 * are ignored and work is bounded to 256 accepted columns. */
export function parseTableColumnWidths(value: string): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  for (const part of value.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0 || part.indexOf("=", eq + 1) >= 0) continue;
    const token = part.slice(eq + 1).trim();
    if (!/^\d+$/.test(token)) continue;
    const width = Number(token);
    if (!Number.isSafeInteger(width) || width < TABLE_COLUMN_MIN_WIDTH || width > TABLE_COLUMN_MAX_WIDTH) continue;
    try {
      const key = decodeURIComponent(part.slice(0, eq).trim());
      if (!tableColumnKeyValid(key)) continue;
      out.set(key, width);
      if (out.size >= TABLE_COLUMN_WIDTH_LIMIT) break;
    } catch { /* malformed URI escapes are isolated to one entry */ }
  }
  return out;
}

/** Serialize valid identity-keyed table widths deterministically. Work is
 * bounded to 256 columns; callers publish through the document edit door. */
export function serializeTableColumnWidths(widths: ReadonlyMap<string, number>): string {
  return [...widths.entries()]
    .filter(([key, width]) => tableColumnKeyValid(key) && Number.isFinite(width))
    .map(([key, width]) => [encodeURIComponent(key), Math.min(TABLE_COLUMN_MAX_WIDTH, Math.max(TABLE_COLUMN_MIN_WIDTH, Math.round(width)))] as const)
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .slice(0, TABLE_COLUMN_WIDTH_LIMIT)
    .map(([key, width]) => `${key}=${width}`).join(";");
}
export const SHEET_BUILTIN_FIELDS = ["state", "priority", "scheduled", "deadline", "tags", "page"] as const;
export const SCHEMA_PROP_TYPES = ["text", "number", "date", "datetime", "checkbox", "list", "ref", "geo"] as const;

/** The label of a declared field type, for the field menus and the property panel: one
 *  source, so a column is not called "Date and time" in one place and "datetime" in
 *  another. An enum is a list of choices and says so. */
export function fieldTypeLabel(type: FieldType): UiText {
  // A column that shows a property of the record it points at presents as the type it SHOWS: the
  // wrapper says where a value comes from, never what it looks like (ADR 0099).
  if (isShowsProperty(type)) return fieldTypeLabel(type.shows);
  if (typeof type === "object") return msg("sheet-type-enum");
  switch (type) {
    case "number": return msg("sheet-type-number");
    case "date": return msg("sheet-type-date");
    case "datetime": return msg("sheet-type-datetime");
    case "checkbox": return msg("sheet-type-checkbox");
    case "list": return msg("sheet-type-list");
    case "ref": return msg("sheet-type-ref");
    // A place: `location:: 12.9716, 77.5946` — the column offers the map square for it
    // on hover, and the value keeps the text a person wrote (ADR 0098).
    case "geo": return msg("sheet-type-geo");
    default: return msg("sheet-type-text");
  }
}
function isSchemaPropType(value: string): value is typeof SCHEMA_PROP_TYPES[number] {
  return (SCHEMA_PROP_TYPES as readonly string[]).includes(value);
}

export function isSheetBuiltinField(name: string): boolean {
  return (SHEET_BUILTIN_FIELDS as readonly string[]).includes(name);
}

/** The TYPE a builtin column's value actually has — the substrate's own, not a declared one:
 *  `deadline` and `scheduled` are dates, `tags` a list, `state` a marker, `priority` a priority,
 *  `page` a page. Every builtin column is visible whether or not a record carries a value yet
 *  ("not every block has a deadline"), and each says what it is instead of a vague "builtin". */
export function builtinTypeLabel(field: string): UiText {
  switch (field) {
    case "scheduled":
    case "deadline": return msg("sheet-type-date");
    case "tags": return msg("sheet-type-list");
    case "state": return msg("sheet-type-marker");
    case "priority": return msg("sheet-type-priority");
    case "page": return msg("sheet-type-page");
    default: return msg("sheet-type-builtin");
  }
}

/** Visit stored schema entries, including unsupported types, O(value bytes).
 * An already split value avoids resplitting for lossless writers.
 * Key offsets are UTF-16 within each segment; callbacks can preserve every byte
 * during rename. No entry objects are allocated. Type admission is parseFields'
 * policy; malformed/unknown entries remain available to a lossless writer. */
export function visitFieldSchema(value: string | readonly string[], visit: (segment: string, index: number, name: string, keyStart: number, valueStart: number) => void): void {
  const segments = typeof value === "string" ? value.split(";") : value;
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index];
    const eq = segment.indexOf("=");
    if (eq < 0) continue;
    const left = segment.slice(0, eq);
    const name = left.trim();
    visit(segment, index, name, left.indexOf(name), eq + 1);
  }
}

/** Whether a piece of a `tine.*` config value may be a scalar (§3.1's rule): non-blank, and free
 *  of the syntax that would make the value mean something else. Exported because the tag
 *  defaults grammar (`tagSchema.ts` `tine.defaults::`) is the same `k=v` family and must admit
 *  exactly what the field grammar admits — one rule, not two spellings of it. */
export function scalarSafe(value: string): boolean {
  return value.trim() !== "" && !/(\[\[|\(\(|\{\{|#|`|[=;\n\r])/.test(value);
}

function parseColWidths(value: string): ReadonlyMap<number, number> {
  const out = new Map<number, number>();
  for (const part of value.split(";")) {
    const m = /^\s*(\d+)\s*=\s*(\d+)\s*$/.exec(part);
    if (!m) continue;
    out.set(Number(m[1]), Number(m[2]));
  }
  return out;
}

function parseColAggregates(value: string): ReadonlyMap<string, AggregateFn> {
  const out = new Map<string, AggregateFn>();
  for (const part of value.split(";")) {
    const segment = decodeAggregateSegment(part, "sheet");
    if (segment) out.set(part.slice(segment.keyStart, segment.keyEnd), segment.fn as AggregateFn);
  }
  return out;
}

export function parseFields(value: string): readonly FieldSpec[] {
  const out: FieldSpec[] = [];
  const seen = new Set<string>();
  visitFieldSchema(value, (segment, _index, name, _keyStart, valueStart) => {
    if (!scalarSafe(name) || seen.has(name)) return;
    const token = segment.slice(valueStart).trim();

    if (isSheetBuiltinField(name)) {
      if (token !== name) return;
      seen.add(name);
      out.push({ field: name as FieldId, type: "builtin" });
      return;
    }

    let type: FieldType | null = null;
    if (isSchemaPropType(token)) {
      type = token as FieldType;
    } else if (token.startsWith("enum:")) {
      const values = token
        .slice("enum:".length)
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);
      if (values.length > 0 && values.every(scalarSafe)) type = { enum: values };
    } else {
      // `<type>:<property>` — a column that SHOWS a property of the record its value points at
      // (ADR 0099). The property is a property NAME, so it may not hold the schema's own syntax
      // or a second colon: a value the grammar cannot read is not a lookup, and the entry is
      // left out exactly as an unknown type is (the lossless writer keeps every byte).
      const colon = token.indexOf(":");
      if (colon > 0) {
        const base = token.slice(0, colon);
        const property = token.slice(colon + 1).trim();
        if (isSchemaPropType(base) && !property.includes(":") && scalarSafe(property)) type = { shows: base, property };
      }
    }
    if (!type) return;
    seen.add(name);
    out.push({ field: `prop:${name}`, type });
  });
  return out;
}

export function serializeColWidths(widths: ReadonlyMap<number, number>): string {
  return [...widths.entries()]
    .filter(([col, px]) => Number.isInteger(col) && col >= 0 && Number.isFinite(px) && px >= 0)
    .sort(([a], [b]) => a - b)
    .map(([col, px]) => `${col}=${Math.round(px)}`)
    .join(";");
}

export function serializeColAggregates(aggregates: ReadonlyMap<string, AggregateFn>): string {
  return [...aggregates.entries()]
    .filter(([key, fn]) => key.trim() && !/[=;\n\r]/.test(key) && isAggregateFn(fn))
    .sort(([a], [b]) => {
      const ai = /^\d+$/.test(a) ? Number(a) : null;
      const bi = /^\d+$/.test(b) ? Number(b) : null;
      if (ai != null && bi != null) return ai - bi;
      if (ai != null) return -1;
      if (bi != null) return 1;
      return a.localeCompare(b);
    })
    .map(([key, fn]) => `${key}=${fn}`)
    .join(";");
}

export function serializeFields(fields: readonly FieldSpec[]): string {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const spec of fields) {
    if (isSheetBuiltinField(spec.field)) {
      if (spec.type !== "builtin" || seen.has(spec.field)) continue;
      seen.add(spec.field);
      out.push(`${spec.field}=${spec.field}`);
      continue;
    }
    if (!spec.field.startsWith("prop:")) continue;
    const name = spec.field.slice(5).trim();
    if (!scalarSafe(name) || seen.has(name)) continue;
    let token: string | null = null;
    if (typeof spec.type === "string") {
      if (spec.type !== "builtin" && isSchemaPropType(spec.type)) token = spec.type;
    } else if (isShowsProperty(spec.type)) {
      // `number:amount` round-trips exactly as it was written (ADR 0099): the property is written
      // back with the reader's own test, so a schema this app cannot read is never rewritten into
      // something else.
      if (isSchemaPropType(spec.type.shows) && !spec.type.property.includes(":") && scalarSafe(spec.type.property)) {
        token = `${spec.type.shows}:${spec.type.property}`;
      }
    } else {
      const values = spec.type.enum.map((v) => v.trim()).filter(Boolean);
      if (values.length > 0 && values.every(scalarSafe)) token = `enum:${values.join(",")}`;
    }
    if (!token) continue;
    seen.add(name);
    out.push(`${name}=${token}`);
  }
  return out.join(";");
}

export function sheetConfig(props: readonly [string, string][]): SheetConfig {
  let view: SheetView | null = null;
  let groupBy: string | null = null;
  let header = false;
  let colWidths: ReadonlyMap<number, number> = new Map();
  let colAggregates: ReadonlyMap<string, AggregateFn> = new Map();
  let fields: readonly FieldSpec[] = [];
  let filter: string | null = null;
  let vocabulary: string | null = null;
  let fit = false;

  for (const [rawKey, rawValue] of props) {
    const key = rawKey.trim().toLowerCase();
    const value = rawValue.trim();
    if (key === "tine.view") {
      const lower = value.toLowerCase();
      view = VIEWS.has(lower as SheetView) ? (lower as SheetView) : null;
    } else if (key === "tine.group-by") {
      groupBy = value || null;
    } else if (key === "tine.header") {
      header = value.toLowerCase() === "true";
    } else if (key === "tine.col-widths") {
      colWidths = parseColWidths(value);
    } else if (key === "tine.col-aggregates") {
      colAggregates = parseColAggregates(value);
    } else if (key === "tine.fields") {
      fields = parseFields(value);
    } else if (key === "tine.filter") {
      filter = value ? decodeFormulaExpr(value) : null;
    } else if (key === "tine.vocabulary") {
      vocabulary = value || null;
    } else if (key === "tine.fit") {
      fit = value.toLowerCase() === "true";
    }
  }

  return { view, groupBy, header, colWidths, colAggregates, fields, filter, vocabulary, fit };
}

/** Sheet config straight from a block's raw text, through the ONE block-property
 *  recognizer (`facetsOf`, lsdoc-backed + memoized) — never a second `key::` /
 *  drawer line scanner here (a duplicate recognizer drifts: fence-awareness,
 *  org drawer edge cases). */
export function sheetConfigFromRaw(raw: string, format: Format): SheetConfig {
  return sheetConfig(facetsOf(raw, format).properties);
}

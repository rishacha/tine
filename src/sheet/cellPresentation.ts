import type { FieldType } from "./config";
import { isShowsProperty } from "./config";
import { isFormulaField, isTagsFieldId, type FieldId, type FieldValue } from "./fields";
import { formulaValueText } from "./formulaEval";
import type { FormulaValue } from "./formula";
import { parseIsoDateLike } from "./typed";
import { formatGeoPoint, parseGeoValue } from "../map/geo";
import { t } from "../i18n";
import { parseBlockRefValue, parsePageRefValue, type RefResolution } from "../vocab/refValue";

/** How one sheet cell value is presented. The live cell renderer and the static
 *  export both read THIS answer; neither re-decides what a value looks like. */
export type CellView =
  | { k: "none" }
  | { k: "marker"; raw: string; text: string }
  | { k: "priority"; raw: string; text: string }
  | { k: "date"; cls: "scheduled" | "deadline"; text: string }
  | { k: "chips"; values: string[] }
  | { k: "check"; checked: boolean }
  | { k: "inline"; text: string }
  | { k: "error"; message: string }
  /** `note` discloses an aggregate that skipped inputs (§9.4) — drawn beside the value,
   *  never merged into `text`, so the number a cell SHOWS stays the number a footer sums. */
  | { k: "plain"; text: string; note?: string };

/** True for a declared enumerated field type. */
export function isEnumFieldType(type: FieldType | undefined): type is { enum: readonly string[] } {
  return typeof type === "object" && type !== null && "enum" in type;
}

/** The value a cell shows: an unset checkbox property reads as `false`. */
export function displayFieldValue(field: FieldId, type: FieldType | undefined, value: FieldValue | null): FieldValue | null {
  if (value) return value;
  return field.startsWith("prop:") && type === "checkbox" ? { text: "false", raw: "false" } : null;
}

function formulaCellView(value: FormulaValue | null): CellView {
  switch (value?.kind) {
    case "error": return { k: "error", message: value.message };
    // A rollup that skipped children says so beside its number, with the same string the
    // query footer uses for a summary's skips (§9.4). The `text` stays the bare number.
    case "number": return {
      k: "plain",
      text: formulaValueText(value),
      ...(value.disclosure ? { note: t("query-skipped-non-numeric", { count: value.disclosure.skipped }) } : {}),
    };
    case "text": case "duration": return { k: "plain", text: formulaValueText(value) };
    case "date": return { k: "date", cls: "scheduled", text: formulaValueText(value) };
    case "boolean": return { k: "check", checked: value.value };
    case "list": return { k: "chips", values: value.values.map((v) => formulaValueText(v)) };
    default: return { k: "none" };
  }
}

/** Shown for a `ref` whose id is not in the configured vocabulary (§11.5). A plain
 *  string, like the formula engine's error messages: errors are values, not i18n. */
const MISSING_REFERENCE = "This reference is not in the vocabulary (the block may have been deleted).";

/** The tags a tags cell draws as chips: the parsed items when the reader supplied
 *  them, else the raw value split on commas and whitespace, each without its `#`. */
function tagChipValues(value: FieldValue): string[] {
  const items = value.items ?? (value.raw ?? value.text ?? "").split(/[,\s]+/);
  return items.map((tag) => tag.trim().replace(/^#+/, "")).filter(Boolean);
}

function propCellView(type: FieldType | undefined, value: FieldValue, resolveRef?: (id: string) => RefResolution | null): CellView {
  const raw = (value.raw ?? value.text).trim();
  // A column that SHOWS a property of the record its value points at presents as the type it
  // declared that property to have (ADR 0099): `number:amount` is a number, `geo:place` a place.
  // The wrapper decided where the value came from; what it looks like is this function's one
  // question. A value the wrapper could not read through (no resolver, a target this store cannot
  // see) is still the reference the file writes, and the `ref` branch answers for it below.
  const base = isShowsProperty(type) ? type.shows : type;
  if (base === "checkbox") {
    const lower = raw.toLowerCase();
    if (lower === "true" || lower === "false") return { k: "check", checked: lower === "true" };
  }
  if ((base === undefined || base === "date" || base === "datetime") && parseIsoDateLike(raw) !== null) return { k: "date", cls: "scheduled", text: raw };
  if (isEnumFieldType(base) && base.enum.includes(raw)) return { k: "chips", values: [raw] };
  if (base === "list") {
    const values = raw.split(",").map((v) => v.trim()).filter(Boolean);
    if (values.length > 0) return { k: "chips", values };
  }
  if (base === "ref" || isShowsProperty(type)) {
    // A block reference shows the referenced block's display path. Resolution is a
    // store read, so the caller supplies it (ADR 0086); `null` means "cannot say"
    // (no vocabulary configured, or its page is not loaded) and the raw `((id))` is
    // kept — never a false "deleted" ⚠. Only a resolver that can see the whole
    // vocabulary may answer `missing`, which renders the visible ⚠ state (§11.5).
    const id = parseBlockRefValue(raw);
    if (id) {
      const resolved = resolveRef ? resolveRef(id) : null;
      if (resolved?.kind === "resolved") return { k: "inline", text: resolved.path };
      if (resolved?.kind === "missing") return { k: "error", message: MISSING_REFERENCE };
      return { k: "inline", text: raw };
    }
    if (/^\[\[[^\]\n\r]+\]\]$/.test(raw)) return { k: "inline", text: raw };
  }
  if (base === "geo") {
    // A place cell shows its LABEL when the value carries one (`… @ Mysuru Palace`),
    // because that is what the person called it, and the bare pair otherwise. It is a
    // `plain` view: the map square is the cell renderer's own affordance (ADR 0098), so
    // nothing here reaches for a tile or a component.
    const place = parseGeoValue(raw);
    if (place) return { k: "plain", text: place.label ?? formatGeoPoint(place.point) };
    // A value that NAMES a place page (`location:: [[Fort Kochi]]`) reads as that place: a place is
    // a page that owns its coordinates and a `{{map}}` block (ADR 0098/0099), so the NAME comes from
    // the value — which is why the cell can say it before the page is in the working set — and the
    // square follows once the page's own `location::` has been read.
    const page = parsePageRefValue(raw);
    if (page) return { k: "plain", text: page };
  }
  return { k: "inline", text: value.text };
}

/** Presentation of one cell; O(value length), pure. A whole ISO date/time value IS a date
 *  value (Logseq's model), so an UNDECLARED column shows the same chip a declared one does —
 *  a block needs no schema for its timestamp to read as one. `resolveRef`, when supplied,
 *  turns a `ref` field's `((block-id))` into a display path (the live renderer passes a
 *  vocabulary resolver; the static export omits it and keeps the raw token). `null` from the
 *  resolver means "cannot say" — the raw token is shown. */
export function cellView(field: FieldId, type: FieldType | undefined, value: FieldValue | null, formulaValue?: FormulaValue | null, resolveRef?: (id: string) => RefResolution | null): CellView {
  if (isFormulaField(field)) return formulaCellView(formulaValue ?? null);
  if (!value) return { k: "none" };
  const text = value.text ?? "";
  // The tags column, however it is spelled: the builtin `tags` field, or `prop:tags`
  // when a `tine.fields::` schema declares it. Its value is a LIST of tags, so it
  // draws chips. Without this the schema spelling fell through to `propCellView`'s
  // text branch and printed "restaurants, work" — plain text that reads exactly like
  // an unpicked value, and leaves the cell with no chip control at all.
  if (isTagsFieldId(field)) return { k: "chips", values: tagChipValues(value).map((tag) => `#${tag}`) };
  switch (field) {
    case "state": return { k: "marker", raw: value.raw ?? "", text };
    case "priority": return { k: "priority", raw: value.raw ?? "", text };
    case "scheduled": return { k: "date", cls: "scheduled", text };
    case "deadline": return { k: "date", cls: "deadline", text };
    case "page": return { k: "inline", text };
    default: return field.startsWith("prop:") ? propCellView(type, value, resolveRef) : { k: "none" };
  }
}

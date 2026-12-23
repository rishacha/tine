import { dateToUtcDate, errorValue, nullValue, type FormulaValue } from "../value";

/** One candidate record a `lookup` may match: its tags and a reader for any field.
 *  The reader returns the same `FormulaValue` a formula would see for that field, so
 *  a lookup and an ordinary column can never disagree about a value's type. */
export interface LookupRow {
  tags(): readonly string[];
  field(name: string): FormulaValue;
}

/** The records available to `lookup` in a given evaluation context. A sheet supplies
 *  its own rows here; a context with no source makes `lookup` an honest error, never a
 *  silent empty answer (`.plans/lifeos.md` §8.2: resolve through the data at hand, no
 *  new index). `chain` is the caller's dependency path, so a row may evaluate a DERIVED
 *  field while the cycle stays detectable (§9.6). */
export type LookupSource = (tag: string, chain: readonly string[]) => readonly LookupRow[];

/** `lookup(tag, key, value, returnKey [, dateKey [, direction]])` (§8.2, §9.3).
 *
 *  Returns `returnKey`'s value from the records carrying `tag` whose `key` equals
 *  `value`; with `dateKey`, the candidate whose `dateKey` is the **latest** (the plan's
 *  "preferring the most recent"), and an undated candidate is skipped because it cannot
 *  be ordered. With `direction` the reference date is **this block's own** `dateKey`
 *  value and the pick is the NEAREST record strictly on that side — `"before"` gives the
 *  previous meter reading (§5.32), `"after"` the next one — which is also why the current
 *  record cannot match itself. No match is `null`, never an invented value. */
export function applyLookup(
  values: readonly FormulaValue[],
  source: LookupSource | undefined,
  chain: readonly string[] = [],
  ownField?: (name: string) => FormulaValue,
): FormulaValue {
  if (!source) return errorValue("lookup is not available here");
  if (values.length < 4 || values.length > 6) return errorValue("lookup expects 4 to 6 arguments");
  const [tagArg, keyArg, valueArg, retArg, dateArg, directionArg] = values;
  const text = (label: string, value: FormulaValue | undefined): string | FormulaValue =>
    value && value.kind === "text" ? value.value : errorValue(`lookup ${label} expects text`);
  const tag = text("argument 1 (a tag)", tagArg);
  if (typeof tag !== "string") return tag;
  const key = text("argument 2 (a key)", keyArg);
  if (typeof key !== "string") return key;
  const ret = text("argument 4 (a key)", retArg);
  if (typeof ret !== "string") return ret;
  if (dateArg && dateArg.kind !== "text") return errorValue("lookup argument 5 expects text (a date key)");
  if (directionArg && directionArg.kind !== "text") return errorValue('lookup argument 6 expects "before" or "after"');
  const direction = directionArg ? directionArg.value : null;
  if (direction !== null && direction !== "before" && direction !== "after") {
    return errorValue('lookup argument 6 expects "before" or "after"');
  }
  if (direction !== null && !dateArg) return errorValue("lookup needs a date key (argument 5) to look before/after");

  const tagName = bareName(tag);
  const candidates = source(bareName(tag), chain).filter((row) =>
    row.tags().some((name) => bareName(name).toLowerCase() === tagName.toLowerCase()),
  );

  // Before/after compare against THIS block's own date, so the result is "the previous
  // reading" rather than "any earlier record" (§5.32).
  const dateKey = dateArg ? bareName((dateArg as { value: string }).value) : null;
  let referenceMs: number | null = null;
  if (direction !== null && dateKey) {
    const own = ownField ? ownField(dateKey) : null;
    if (!own || own.kind !== "date") return errorValue(`lookup needs this block's own ${dateKey} to look ${direction}`);
    referenceMs = dateToUtcDate(own).getTime();
  }
  const before = direction === "before";
  // No direction and "before" both want the LATEST dated record; only "after" wants the
  // earliest (the nearest one after the reference).
  const preferLater = direction !== "after";

  let best: FormulaValue | null = null;
  let bestMs = -Infinity;
  for (const row of candidates) {
    if (!sameValue(row.field(bareName(key)), valueArg)) continue;
    const returned = row.field(bareName(ret));
    if (!dateKey) {
      if (best === null) best = returned; // first matching record, in source order
      continue;
    }
    const when = row.field(dateKey);
    if (when.kind !== "date") continue;
    const ms = dateToUtcDate(when).getTime();
    if (referenceMs !== null && (before ? ms >= referenceMs : ms <= referenceMs)) continue; // strictly on that side
    if (best === null || (preferLater ? ms > bestMs : ms < bestMs)) {
      bestMs = ms;
      best = returned;
    }
  }
  return best === null ? nullValue() : best;
}

export function bareName(name: string): string {
  return (name.startsWith("#") ? name.slice(1) : name).trim();
}

/** Match two values for a lookup's `key = value` test: numbers and texts compare by
 *  their own type; anything else falls back to the displayed text, so a `ref`/`date`
 *  value typed by hand still matches its printed form. */
function sameValue(a: FormulaValue, b: FormulaValue): boolean {
  if (a.kind === "number" && b.kind === "number") return a.value === b.value;
  if (a.kind === "text" && b.kind === "text") return a.value === b.value;
  if (a.kind === "boolean" && b.kind === "boolean") return a.value === b.value;
  return displayText(a) === displayText(b);
}

function displayText(value: FormulaValue): string {
  switch (value.kind) {
    case "text":
      return value.value;
    case "number":
      return String(value.value);
    case "boolean":
      return value.value ? "true" : "false";
    case "date":
      return value.source;
    case "duration":
      return `${value.n}${value.unit}`;
    case "list":
      return value.values.map(displayText).join(",");
    case "null":
      return "";
    case "error":
      return value.message;
  }
}

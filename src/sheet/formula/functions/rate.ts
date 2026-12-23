import { dateToUtcDate, errorValue, numberValue, parseDateValue, type FormulaValue } from "../value";
import { bareName, type LookupSource } from "./lookup";

/** The record kind an exchange rate is stored as (§9.11): a block tagged `#ExchangeRate`
 *  carrying `from`/`to`/`rate`/`as_of`. Dated records are the general shape — a fuel
 *  price series, a tax rate by year — so this is the first caller of a mechanism the
 *  plan reuses for every time-varying conversion. */
const RATE_TAG = "ExchangeRate";

/** `rate(from, to [, as_of])` → number (§9.5, §9.11).
 *
 *  Selects the `#ExchangeRate` record for that pair with the **greatest `as_of` on or
 *  before `as_of`** — the rate that was in effect then. ADR 0084 fixes the tie: equal
 *  dates resolve by source order (a query result is file-ordered), never Map order, so
 *  the same graph yields the same number everywhere. Without an `as_of` argument the
 *  latest rate wins. A record with no numeric `rate` or no date cannot answer and is
 *  skipped; a pair with **no record at all is a visible error, never a zero** (the
 *  storage-sync contract's rule for money, applied to rates). The rate is never inverted
 *  for a missing pair: `EUR→USD` is answered by an `EUR→USD` record or not at all. */
export function applyRate(values: readonly FormulaValue[], source: LookupSource | undefined, chain: readonly string[] = []): FormulaValue {
  if (!source) return errorValue("rate is not available here");
  if (values.length !== 2 && values.length !== 3) return errorValue("rate expects 2 or 3 arguments");
  const from = currencyArg(values[0], "argument 1 (from currency)");
  if (typeof from !== "string") return from;
  const to = currencyArg(values[1], "argument 2 (to currency)");
  if (typeof to !== "string") return to;
  const asOf = asOfMs(values[2]);
  if (typeof asOf === "string") return errorValue("rate argument 3 expects a date");
  const atMs: number | null = asOf;

  let best: number | null = null;
  let bestMs = -Infinity;
  for (const row of source(RATE_TAG, chain)) {
    if (!row.tags().some((tag) => bareName(tag).toLowerCase() === RATE_TAG.toLowerCase())) continue;
    if (!sameCurrency(row.field("from"), from) || !sameCurrency(row.field("to"), to)) continue;
    const rate = row.field("rate");
    const when = row.field("as_of");
    // A record that cannot be ordered or read is skipped, not guessed at (§9.3).
    if (rate.kind !== "number" || when.kind !== "date") continue;
    const ms = dateToUtcDate(when).getTime();
    if (atMs !== null && ms > atMs) continue; // not yet in effect
    if (ms > bestMs) {
      bestMs = ms;
      best = rate.value;
    }
  }
  if (best === null) {
    const when = asOfLabel(values[2]);
    return errorValue(`No ${from}/${to} ExchangeRate${when ? ` on or before ${when}` : ""}`);
  }
  return numberValue(best);
}

/** The printed form of an `as_of` argument, for naming a failure in the user's terms. */
function asOfLabel(value: FormulaValue | undefined): string {
  if (!value) return "";
  if (value.kind === "date") return value.source;
  return value.kind === "text" ? value.value.trim() : "";
}

/** A currency argument: text, compared case-insensitively and without its `#`. */
function currencyArg(value: FormulaValue | undefined, label: string): string | FormulaValue {
  if (!value || value.kind !== "text") return errorValue(`rate ${label} expects text`);
  return bareName(value.value).toUpperCase();
}

/** The instant an `as_of` argument names, or `null` when it was omitted. A string that
 *  is not a date is the caller's error (`typeof === "string"` under a numeric union). */
function asOfMs(value: FormulaValue | undefined): number | null | string {
  if (!value) return null;
  if (value.kind === "date") return dateToUtcDate(value).getTime();
  if (value.kind !== "text") return "bad";
  const parsed = parseDateValue(value.value.trim());
  return parsed ? dateToUtcDate(parsed).getTime() : "bad";
}

function sameCurrency(value: FormulaValue, want: string): boolean {
  return value.kind === "text" && bareName(value.value).toUpperCase() === want;
}

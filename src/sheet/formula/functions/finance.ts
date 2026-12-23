/** §9.5 financial helpers — plan task 2.5: `sln`, `pow`, `coalesce`, `round(x, n)`.
 *
 *  Pure and total. These receive already-evaluated values and return a value: every
 *  failure is an error VALUE (a ⚠ chip with the message on hover, §9.6), never a
 *  throw. Nothing here reads the document or writes to it, so the module is also
 *  what `evalCall` delegates to — argument evaluation stays in `../eval.ts`. */
import { errorValue, nullValue, numberValue, type FormulaErrorValue, type FormulaValue } from "../value";

/** The call names `evalCall` routes here. A Set (not an array) so the evaluator can
 *  ask "is this one of ours?" without a string→union cast. */
export const FINANCE_FUNCTIONS: ReadonlySet<string> = new Set(["sln", "pow", "coalesce", "round"]);

function numericArg(name: string, args: readonly FormulaValue[], index: number): number | FormulaErrorValue {
  const value = args[index];
  return value.kind === "number" ? value.value : errorValue(`${name} argument ${index + 1} expects number`);
}

function isError(value: number | FormulaErrorValue): value is FormulaErrorValue {
  return typeof value !== "number";
}

function arityError(name: string, args: readonly FormulaValue[], count: number): FormulaErrorValue | null {
  return args.length === count ? null : errorValue(`${name} expects ${count} argument${count === 1 ? "" : "s"}`);
}

/** A finite result, or an error: `Infinity`/`NaN` must never reach a column. */
function finite(name: string, value: number): FormulaValue {
  return Number.isFinite(value) ? numberValue(value) : errorValue(`${name} result is not a finite number`);
}

/** `sln(cost, salvage, life)` — straight-line depreciation per period (§5.3). */
export function financeSln(args: readonly FormulaValue[]): FormulaValue {
  const wrongArity = arityError("sln", args, 3);
  if (wrongArity) return wrongArity;
  const cost = numericArg("sln", args, 0);
  if (isError(cost)) return cost;
  const salvage = numericArg("sln", args, 1);
  if (isError(salvage)) return salvage;
  const life = numericArg("sln", args, 2);
  if (isError(life)) return life;
  if (life === 0) return errorValue("sln expects a non-zero life");
  return finite("sln", (cost - salvage) / life);
}

/** `pow(base, exp)` — exponentiation; amortization leans on it (§9.11). */
export function financePow(args: readonly FormulaValue[]): FormulaValue {
  const wrongArity = arityError("pow", args, 2);
  if (wrongArity) return wrongArity;
  const base = numericArg("pow", args, 0);
  if (isError(base)) return base;
  const exp = numericArg("pow", args, 1);
  if (isError(exp)) return exp;
  return finite("pow", base ** exp);
}

/** `coalesce(a, b, …)` — the first argument that is not null. An **error is not
 *  swallowed**: a broken `a` must surface rather than be masked by the default `b`
 *  (§9.6 — an error is a value the cell shows). */
export function financeCoalesce(args: readonly FormulaValue[]): FormulaValue {
  if (args.length === 0) return errorValue("coalesce expects at least 1 argument");
  for (const arg of args) {
    if (arg.kind === "error") return arg;
    if (arg.kind !== "null") return arg;
  }
  return nullValue();
}

/** `round(x[, n])` — explicit rounding for money and units (§9.7). `n` may be
 *  negative to round to tens or hundreds. Binary drift is corrected before the
 *  round, so `round(1.005, 2)` is `1.01`, not `1`; exact-decimal ledger arithmetic
 *  is a separate, larger job (plan 2.7). */
export function financeRound(args: readonly FormulaValue[]): FormulaValue {
  if (args.length !== 1 && args.length !== 2) return errorValue("round expects 1 or 2 arguments");
  const x = numericArg("round", args, 0);
  if (isError(x)) return x;
  const places = args.length === 2 ? numericArg("round", args, 1) : 0;
  if (isError(places)) return places;
  if (!Number.isInteger(places)) return errorValue("round expects a whole number of places");
  // Money and units never need more; the bound keeps `10 ** places` out of Infinity.
  if (Math.abs(places) > 100) return errorValue("round expects places between -100 and 100");
  const step = 10 ** Math.abs(places);
  // Divide for negative places so the multiply-back is integer × integer and exact
  // (1234.5 → 1200); `toPrecision(15)` clears binary drift before the round.
  const scaled = Number((places >= 0 ? x * step : x / step).toPrecision(15));
  const rounded = Math.round(scaled);
  return finite("round", places >= 0 ? rounded / step : rounded * step);
}

/** Route a `FINANCE_FUNCTIONS` name to its handler. Unknown names cannot reach here
 *  (`evalCall` checks the set first); the fallthrough keeps the return type total. */
export function applyFinanceFunction(name: string, args: readonly FormulaValue[]): FormulaValue {
  if (name === "sln") return financeSln(args);
  if (name === "pow") return financePow(args);
  if (name === "coalesce") return financeCoalesce(args);
  if (name === "round") return financeRound(args);
  return errorValue(`Unknown function ${name}`);
}

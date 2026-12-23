import { decimalSum } from "../decimal";
import { errorValue, numberValue, type FormulaValue } from "../value";

/** A rollup over a block's child blocks (§8.4 / phase 2.3). The values arrive already
 *  evaluated — one per child — because the evaluator must run the expression in each
 *  child's own field context, which a value-only handler cannot do. */
export type RollupKind = "sum" | "avg";

/** Sum or average a block's own children (§9.4). The semantics are the query engine's
 *  aggregate semantics — the "existing sum/skip reporting" — so a rollup and a footer
 *  never disagree: a child that is absent (`null`) or not a number **skips and is
 *  counted**, `avg` divides by its **contributors** rather than the child count (prose
 *  children must not drag an average down), and there is **never a silent zero** for a
 *  question that has no numeric answer. `skipped` rides the number as `disclosure`, so
 *  the cell can report it the way `QueryResultParts` reports a summary's skips.
 *
 *  Two deliberate departures from the engine, both because a formula is block-local:
 *  an `error` child (the child's OWN expression failed) propagates rather than being
 *  counted as a skip — errors are values (ADR 0028) and must not be disguised as
 *  "no data"; and "no honest number" is an error value naming the reason, because the
 *  formula layer has no marker cell and an error chip is the one honest, visible way to
 *  say "the average of no numbers is not zero". */
export function reduceChildValues(kind: RollupKind, values: readonly FormulaValue[]): FormulaValue {
  if (values.length === 0) return errorValue(`${kind}(children, …): the block has no children`);
  let contributors = 0;
  const numbers: number[] = [];
  for (const value of values) {
    if (value.kind === "error") return value;
    if (value.kind === "number" && Number.isFinite(value.value)) {
      numbers.push(value.value);
      contributors += 1;
    }
  }
  const skipped = values.length - contributors;
  if (contributors === 0) return errorValue(`${kind}(children, …): no numeric children (${skipped} skipped)`);
  // Money totals are added as exact decimals, so a ledger of cents never drifts (§9.7):
  // the sum of the children is the sum their entries name.
  const total = decimalSum(numbers);
  const result = kind === "sum" ? total : total / contributors;
  if (!Number.isFinite(result)) return errorValue(`${kind}(children, …): the total is not finite`);
  return skipped > 0 ? { kind: "number", value: result, disclosure: { skipped } } : numberValue(result);
}


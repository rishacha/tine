import type { Ast, BinaryOp } from "./parser";
import { daysInCalendarMonth, utcCalendarMillis } from "../typed";
import {
  booleanValue,
  dateToUtcDate,
  dateValueFromDate,
  errorValue,
  isErrorValue,
  makeDateValue,
  nullValue,
  numberValue,
  parseDurationValue,
  spanDuration,
  textValue,
  wallClockAsCalendarDate,
  type FormulaDateValue,
  type FormulaDurationValue,
  type FormulaErrorValue,
  type FormulaValue,
} from "./value";
import { FINANCE_FUNCTIONS, applyFinanceFunction } from "./functions/finance";
import { applyLookup, type LookupSource } from "./functions/lookup";
import { applyRate } from "./functions/rate";
import { decimalAdd } from "./decimal";
import { reduceChildValues } from "./functions/rollup";

export interface FormulaEvalContext {
  field(name: string): FormulaValue;
  formulaAst(name: string): Ast | null;
  /** The clock as an instant whose LOCAL getters are the user's wall clock, as
   *  `appNow()` returns it. `evaluate` converts it once (`wallClockAsCalendarDate`). */
  now: Date;
  /** The records `lookup()` may resolve against (§8.2). Absent means no lookup data in
   *  this context, so `lookup` is an error rather than a silent empty answer. */
  lookupRows?: LookupSource;
  /** A field reader per child block, for rollups (`sum(children, …)`, §8.4). A thunk so
   *  a block with no rollup pays nothing; absent means no child blocks here. */
  childFields?: () => readonly ((name: string) => FormulaValue)[];
  /** The block these formulas belong to. Cycle chains qualify every entry with it
   *  (`blockId::name`), so a lookup that reads ANOTHER block's formula joins the same
   *  DAG without two blocks' same-named formulas colliding (§9.6). Absent for a
   *  context that is not a block's own (tests, a one-off expression). */
  blockKey?: string;
}

/** `now` here is already in the calendar frame: UTC getters read the wall clock. */
interface EvaluationContext extends FormulaEvalContext { memo: Map<string, FormulaValue> }

type MemberHandler = (target: FormulaValue, args: readonly FormulaValue[] | null, ctx: EvaluationContext) => FormulaValue;
type MemberTable = Partial<Record<FormulaValue["kind"], Record<string, MemberHandler>>>;

const DAY_MS = 24 * 60 * 60 * 1000;

function typeName(value: FormulaValue): string {
  return value.kind;
}

function fixedArgs(name: string, args: readonly FormulaValue[] | null, count: number): readonly FormulaValue[] | FormulaErrorValue {
  if (args == null) return errorValue(`${name} must be called with ()`);
  return args.length === count ? args : errorValue(`${name} expects ${count} argument${count === 1 ? "" : "s"}`);
}

function isArgList(value: readonly FormulaValue[] | FormulaErrorValue): value is readonly FormulaValue[] {
  return Array.isArray(value);
}

function propertyOrZeroArity(name: string, args: readonly FormulaValue[] | null): FormulaErrorValue | null {
  if (args == null || args.length === 0) return null;
  return errorValue(`${name} expects 0 arguments`);
}

function textArg(name: string, args: readonly FormulaValue[], index: number): string | FormulaErrorValue {
  const value = args[index];
  return value.kind === "text" ? value.value : errorValue(`${name} argument ${index + 1} expects text`);
}

function numberArg(name: string, args: readonly FormulaValue[], index: number): number | FormulaErrorValue {
  const value = args[index];
  return value.kind === "number" ? value.value : errorValue(`${name} argument ${index + 1} expects number`);
}

function firstErrorDeep(value: FormulaValue): FormulaErrorValue | null {
  if (isErrorValue(value)) return value;
  if (value.kind === "list") {
    for (const item of value.values) {
      const found = firstErrorDeep(item);
      if (found) return found;
    }
  }
  return null;
}

function durationFromValue(value: FormulaValue): FormulaDurationValue | null {
  if (value.kind === "duration") return value;
  if (value.kind === "text") return parseDurationValue(value.value);
  return null;
}

function addMonths(value: FormulaDateValue, delta: number): FormulaValue {
  const source = dateToUtcDate(value);
  const monthIndex = source.getUTCFullYear() * 12 + source.getUTCMonth() + delta;
  const y = Math.floor(monthIndex / 12);
  const m = ((monthIndex % 12) + 12) % 12;
  const d = Math.min(source.getUTCDate(), daysInCalendarMonth(y, m));
  // Calendar month/year math clamps the day to the target month's end instead
  // of allowing JS Date overflow (Jan 31 + 1M => Feb 28/29, not March).
  return makeDateValue(y, m, d, source.getUTCHours(), source.getUTCMinutes(), value.value.time != null);
}

function addDuration(value: FormulaDateValue, duration: FormulaDurationValue, sign: 1 | -1): FormulaValue {
  const n = duration.n * sign;
  if (duration.unit === "M") return addMonths(value, n);
  if (duration.unit === "y") return addMonths(value, n * 12);

  const unitMs: Record<Exclude<FormulaDurationValue["unit"], "M" | "y">, number> = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: DAY_MS,
    w: 7 * DAY_MS,
  };
  const date = new Date(dateToUtcDate(value).getTime() + n * unitMs[duration.unit]);
  const includeTime = value.value.time != null || duration.unit === "s" || duration.unit === "m" || duration.unit === "h";
  return dateValueFromDate(date, includeTime);
}

function compareValues(op: BinaryOp, left: FormulaValue, right: FormulaValue): FormulaValue {
  if (left.kind !== right.kind) return errorValue(`Cannot compare ${typeName(left)} and ${typeName(right)}`);

  let cmp: number | null = null;
  if (left.kind === "number" && right.kind === "number") cmp = left.value === right.value ? 0 : left.value < right.value ? -1 : 1;
  else if (left.kind === "text" && right.kind === "text") cmp = left.value === right.value ? 0 : left.value < right.value ? -1 : 1;
  else if (left.kind === "boolean" && right.kind === "boolean") cmp = left.value === right.value ? 0 : left.value ? 1 : -1;
  else if (left.kind === "date" && right.kind === "date") {
    const l = dateToUtcDate(left).getTime();
    const r = dateToUtcDate(right).getTime();
    cmp = l === r ? 0 : l < r ? -1 : 1;
  }

  if (cmp == null) return errorValue(`Operator ${op} is not defined for ${typeName(left)}`);
  switch (op) {
    case "<":
      return booleanValue(cmp < 0);
    case "<=":
      return booleanValue(cmp <= 0);
    case ">":
      return booleanValue(cmp > 0);
    case ">=":
      return booleanValue(cmp >= 0);
    default:
      return errorValue(`Operator ${op} is not a comparison`);
  }
}

function deepEqual(left: FormulaValue, right: FormulaValue): boolean {
  if (left.kind !== right.kind) return false;
  switch (left.kind) {
    case "text":
    case "number":
    case "boolean":
      return left.value === (right as typeof left).value;
    case "date":
      return right.kind === "date" && dateToUtcDate(left).getTime() === dateToUtcDate(right).getTime();
    case "duration":
      return (
        right.kind === "duration" &&
        left.n === right.n &&
        left.unit === right.unit &&
        (left.fromMs === undefined) === (right.fromMs === undefined) &&
        left.fromMs === right.fromMs &&
        left.toMs === right.toMs
      );
    case "list":
      return right.kind === "list" && left.values.length === right.values.length && left.values.every((value, i) => deepEqual(value, right.values[i]));
    case "null":
      return true;
    case "error":
      return false;
  }
}

function displayValue(value: FormulaValue): string | FormulaErrorValue {
  if (isErrorValue(value)) return value;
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
    case "list": {
      const out: string[] = [];
      for (const item of value.values) {
        const displayed = displayValue(item);
        if (typeof displayed !== "string") return displayed;
        out.push(displayed);
      }
      return out.join(",");
    }
    case "null":
      return "";
  }
}

function isEmpty(value: FormulaValue): FormulaValue {
  if (isErrorValue(value)) return value;
  if (value.kind === "null") return booleanValue(true);
  if (value.kind === "text") return booleanValue(value.value.length === 0);
  if (value.kind === "list") return booleanValue(value.values.length === 0);
  return booleanValue(false);
}

function formatDate(value: FormulaDateValue, fmt: string): string {
  const date = dateToUtcDate(value);
  const tokens: Record<string, string> = {
    YYYY: String(date.getUTCFullYear()).padStart(4, "0"),
    MM: String(date.getUTCMonth() + 1).padStart(2, "0"),
    DD: String(date.getUTCDate()).padStart(2, "0"),
    HH: String(date.getUTCHours()).padStart(2, "0"),
    mm: String(date.getUTCMinutes()).padStart(2, "0"),
  };
  // `.format` intentionally recognizes only these ADR tokens; all other
  // characters pass through literally.
  return fmt.replace(/YYYY|MM|DD|HH|mm/g, (token) => tokens[token]);
}

function relativeDate(value: FormulaDateValue, ctx: EvaluationContext): FormulaValue {
  const target = utcCalendarMillis(value.value.y, value.value.m, value.value.d);
  const today = utcCalendarMillis(ctx.now.getUTCFullYear(), ctx.now.getUTCMonth(), ctx.now.getUTCDate());
  const days = Math.round((target - today) / DAY_MS);
  if (days === 0) return textValue("today");
  return textValue(days > 0 ? `in ${days}d` : `${Math.abs(days)}d ago`);
}

const SPAN_UNITS_MS: Record<"s" | "m" | "h" | "d" | "w", number> = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: DAY_MS,
  w: 7 * DAY_MS,
};

/** A fixed-length accessor on a duration. A date difference reads its exact span; a
 *  literal (`5d`) converts through its own unit. A duration in months or years has no
 *  fixed length, so asking it for a day/week/hour count is refused, not guessed. */
function durationFixed(target: FormulaDurationValue, wanted: "s" | "m" | "h" | "d" | "w"): number | FormulaErrorValue {
  if (target.fromMs !== undefined && target.toMs !== undefined) {
    return Math.trunc((target.toMs - target.fromMs) / SPAN_UNITS_MS[wanted]);
  }
  if (target.unit === "M" || target.unit === "y") {
    return errorValue(`a duration in ${target.unit === "M" ? "months" : "years"} has no fixed length; subtract two dates instead`);
  }
  return (target.n * SPAN_UNITS_MS[target.unit]) / SPAN_UNITS_MS[wanted];
}

/** Whole calendar months from `fromMs` to `toMs`, truncated toward zero. Real
 *  calendar months, not 30-day blocks; `fromMs`/`toMs` are UTC calendar millis. */
function calendarMonthsBetween(fromMs: number, toMs: number): number {
  if (toMs < fromMs) return -calendarMonthsBetween(toMs, fromMs);
  const a = new Date(fromMs);
  const b = new Date(toMs);
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (b.getUTCDate() < a.getUTCDate()) months -= 1;
  return months;
}

/** A duration's whole months: a date difference reads real calendar months; a literal
 *  reads its own unit when that unit is months or years; anything else is refused. */
function durationMonths(target: FormulaDurationValue): number | FormulaErrorValue {
  if (target.fromMs !== undefined && target.toMs !== undefined) return calendarMonthsBetween(target.fromMs, target.toMs);
  if (target.unit === "M") return target.n;
  if (target.unit === "y") return target.n * 12;
  return errorValue("months needs a date difference, or a duration in months or years");
}

function durationFixedMember(
  name: string,
  wanted: "s" | "m" | "h" | "d" | "w",
  target: FormulaValue,
  args: readonly FormulaValue[] | null,
): FormulaValue {
  const arityError = propertyOrZeroArity(name, args);
  if (arityError) return arityError;
  if (target.kind !== "duration") return errorValue(`${name} expects duration`);
  const n = durationFixed(target, wanted);
  return typeof n === "number" ? numberValue(n) : n;
}

const MEMBER_TABLE: MemberTable = {
  text: {
    contains(target, args) {
      const values = fixedArgs("contains", args, 1);
      if (!isArgList(values)) return values;
      const needle = textArg("contains", values, 0);
      return typeof needle === "string" ? booleanValue(target.kind === "text" && target.value.includes(needle)) : needle;
    },
    lower(target, args) {
      const values = fixedArgs("lower", args, 0);
      if (!isArgList(values)) return values;
      return target.kind === "text" ? textValue(target.value.toLowerCase()) : errorValue("lower expects text");
    },
    trim(target, args) {
      const values = fixedArgs("trim", args, 0);
      if (!isArgList(values)) return values;
      return target.kind === "text" ? textValue(target.value.trim()) : errorValue("trim expects text");
    },
    replace(target, args) {
      const values = fixedArgs("replace", args, 2);
      if (!isArgList(values)) return values;
      const search = textArg("replace", values, 0);
      if (typeof search !== "string") return search;
      const replacement = textArg("replace", values, 1);
      if (typeof replacement !== "string") return replacement;
      return target.kind === "text" ? textValue(target.value.replace(search, replacement)) : errorValue("replace expects text");
    },
    length(target, args) {
      const arityError = propertyOrZeroArity("length", args);
      return arityError ?? (target.kind === "text" ? numberValue(target.value.length) : errorValue("length expects text"));
    },
  },
  number: {
    round(target, args) {
      const values = fixedArgs("round", args, 0);
      if (!isArgList(values)) return values;
      return target.kind === "number" ? numberValue(Math.round(target.value)) : errorValue("round expects number");
    },
    floor(target, args) {
      const values = fixedArgs("floor", args, 0);
      if (!isArgList(values)) return values;
      return target.kind === "number" ? numberValue(Math.floor(target.value)) : errorValue("floor expects number");
    },
    ceil(target, args) {
      const values = fixedArgs("ceil", args, 0);
      if (!isArgList(values)) return values;
      return target.kind === "number" ? numberValue(Math.ceil(target.value)) : errorValue("ceil expects number");
    },
    abs(target, args) {
      const values = fixedArgs("abs", args, 0);
      if (!isArgList(values)) return values;
      return target.kind === "number" ? numberValue(Math.abs(target.value)) : errorValue("abs expects number");
    },
    toFixed(target, args) {
      const values = fixedArgs("toFixed", args, 1);
      if (!isArgList(values)) return values;
      const places = numberArg("toFixed", values, 0);
      if (typeof places !== "number") return places;
      if (!Number.isInteger(places) || places < 0 || places > 100) return errorValue("toFixed argument 1 expects an integer from 0 to 100");
      return target.kind === "number" ? textValue(target.value.toFixed(places)) : errorValue("toFixed expects number");
    },
  },
  date: {
    format(target, args) {
      const values = fixedArgs("format", args, 1);
      if (!isArgList(values)) return values;
      const fmt = textArg("format", values, 0);
      if (typeof fmt !== "string") return fmt;
      return target.kind === "date" ? textValue(formatDate(target, fmt)) : errorValue("format expects date");
    },
    relative(target, args, ctx) {
      const values = fixedArgs("relative", args, 0);
      if (!isArgList(values)) return values;
      return target.kind === "date" ? relativeDate(target, ctx) : errorValue("relative expects date");
    },
    year(target, args) {
      const arityError = propertyOrZeroArity("year", args);
      return arityError ?? (target.kind === "date" ? numberValue(target.value.y) : errorValue("year expects date"));
    },
    month(target, args) {
      const arityError = propertyOrZeroArity("month", args);
      return arityError ?? (target.kind === "date" ? numberValue(target.value.m + 1) : errorValue("month expects date"));
    },
    day(target, args) {
      const arityError = propertyOrZeroArity("day", args);
      return arityError ?? (target.kind === "date" ? numberValue(target.value.d) : errorValue("day expects date"));
    },
  },
  duration: {
    // Fixed-length accessors on any duration (a date difference reads its exact span).
    seconds: (target, args) => durationFixedMember("seconds", "s", target, args),
    minutes: (target, args) => durationFixedMember("minutes", "m", target, args),
    hours: (target, args) => durationFixedMember("hours", "h", target, args),
    days: (target, args) => durationFixedMember("days", "d", target, args),
    weeks: (target, args) => durationFixedMember("weeks", "w", target, args),
    // Calendar-aware: exact for a date difference, native for a literal in M/y.
    months(target, args) {
      const arityError = propertyOrZeroArity("months", args);
      if (arityError) return arityError;
      if (target.kind !== "duration") return errorValue("months expects duration");
      const months = durationMonths(target);
      return typeof months === "number" ? numberValue(months) : months;
    },
    years(target, args) {
      const arityError = propertyOrZeroArity("years", args);
      if (arityError) return arityError;
      if (target.kind !== "duration") return errorValue("years expects duration");
      const months = durationMonths(target);
      if (typeof months !== "number") return months;
      return numberValue(Math.trunc(months / 12));
    },
  },
  list: {
    length(target, args) {
      const arityError = propertyOrZeroArity("length", args);
      return arityError ?? (target.kind === "list" ? numberValue(target.values.length) : errorValue("length expects list"));
    },
    join(target, args) {
      const values = fixedArgs("join", args, 1);
      if (!isArgList(values)) return values;
      const sep = textArg("join", values, 0);
      if (typeof sep !== "string") return sep;
      if (target.kind !== "list") return errorValue("join expects list");
      const out: string[] = [];
      for (const item of target.values) {
        const displayed = displayValue(item);
        if (typeof displayed !== "string") return displayed;
        out.push(displayed);
      }
      return textValue(out.join(sep));
    },
    contains(target, args) {
      const values = fixedArgs("contains", args, 1);
      if (!isArgList(values)) return values;
      if (target.kind !== "list") return errorValue("contains expects list");
      const needleError = firstErrorDeep(values[0]);
      if (needleError) return needleError;
      for (const item of target.values) {
        const itemError = firstErrorDeep(item);
        if (itemError) return itemError;
        if (deepEqual(item, values[0])) return booleanValue(true);
      }
      return booleanValue(false);
    },
  },
};

function evalArgs(args: readonly Ast[], ctx: EvaluationContext, visited: readonly string[]): FormulaValue[] | FormulaErrorValue {
  const out: FormulaValue[] = [];
  for (const arg of args) {
    const value = evalAst(arg, ctx, visited);
    if (isErrorValue(value)) return value;
    out.push(value);
  }
  return out;
}

function evalField(name: string, ctx: EvaluationContext): FormulaValue {
  try {
    return ctx.field(name);
  } catch (err) {
    return errorValue(`Field ${name} failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function evalFormulaRef(name: string, ctx: EvaluationContext, visited: readonly string[]): FormulaValue {
  if (visited.length >= 128) return errorValue("Formula references are nested too deeply");
  // Every entry is qualified by the block it belongs to (`blockId::name`) so a chain that
  // crosses blocks cannot collide by name: a `lookup` reading another block's formula
  // joins this same DAG (§9.6). The message strips the current block's own prefix, so an
  // in-block cycle still reads "a -> b -> a".
  const key = ctx.blockKey ? `${ctx.blockKey}::${name}` : name;
  const prior = visited.indexOf(key);
  if (prior >= 0) {
    const chain = [...visited.slice(prior), key].map((entry) => cycleEntry(ctx, entry)).join(" -> ");
    return errorValue(`Formula cycle: ${chain}`);
  }

  const cached = ctx.memo.get(name);
  if (cached) return cached;
  let ast: Ast | null;
  try {
    ast = ctx.formulaAst(name);
  } catch (err) {
    return errorValue(`Formula ${name} failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!ast) return errorValue(`Unknown formula ${name}`);
  const value = evalAst(ast, ctx, [...visited, key]);
  if (!isErrorValue(value)) ctx.memo.set(name, value);
  return value;
}

/** One chain entry as a reader should see it: this block's own formulas by their bare
 *  name, another block's named as `name (in block)`, so a cross-block cycle names both
 *  members instead of printing opaque ids. */
function cycleEntry(ctx: EvaluationContext, entry: string): string {
  const cut = entry.indexOf("::");
  if (cut < 0) return entry;
  const owner = entry.slice(0, cut);
  const name = entry.slice(cut + 2);
  return owner === ctx.blockKey ? name : `${name} (in ${owner})`;
}

function evalUnary(op: "!" | "-", expr: Ast, ctx: EvaluationContext, visited: readonly string[]): FormulaValue {
  const value = evalAst(expr, ctx, visited);
  if (isErrorValue(value)) return value;
  if (op === "!") return value.kind === "boolean" ? booleanValue(!value.value) : errorValue("! expects boolean");
  return value.kind === "number" ? numberValue(-value.value) : errorValue("Unary - expects number");
}

function evalLogical(op: "&&" | "||", left: FormulaValue, rightAst: Ast, ctx: EvaluationContext, visited: readonly string[]): FormulaValue {
  if (isErrorValue(left)) return left;
  if (left.kind !== "boolean") return errorValue(`${op} expects boolean operands`);
  if (op === "&&" && !left.value) return booleanValue(false);
  if (op === "||" && left.value) return booleanValue(true);
  const right = evalAst(rightAst, ctx, visited);
  if (isErrorValue(right)) return right;
  return right.kind === "boolean" ? booleanValue(right.value) : errorValue(`${op} expects boolean operands`);
}

function evalBinary(op: BinaryOp, left: FormulaValue, rightAst: Ast, ctx: EvaluationContext, visited: readonly string[]): FormulaValue {
  if (op === "&&" || op === "||") return evalLogical(op, left, rightAst, ctx, visited);
  if (isErrorValue(left)) return left;
  const right = evalAst(rightAst, ctx, visited);
  if (isErrorValue(right)) return right;

  if (op === "==" || op === "!=") {
    const nestedError = firstErrorDeep(left) ?? firstErrorDeep(right);
    if (nestedError) return nestedError;
    const equal = deepEqual(left, right);
    return booleanValue(op === "==" ? equal : !equal);
  }

  if (op === "<" || op === "<=" || op === ">" || op === ">=") return compareValues(op, left, right);

  if (op === "+" && left.kind === "text" && right.kind === "text") return textValue(left.value + right.value);
  if (left.kind === "number" && right.kind === "number") {
    if (op === "+") return numberValue(decimalAdd(left.value, right.value));
    if (op === "-") return numberValue(left.value - right.value);
    if (op === "*") return numberValue(left.value * right.value);
    if (op === "/") return right.value === 0 ? errorValue("Division by zero") : numberValue(left.value / right.value);
    if (op === "%") return right.value === 0 ? errorValue("Division by zero") : numberValue(left.value % right.value);
  }

  if (left.kind === "date" && (op === "+" || op === "-")) {
    const duration = durationFromValue(right);
    if (duration) return addDuration(left, duration, op === "+" ? 1 : -1);
  }

  // Two dates subtract to a duration (§9.7). `fromMs`/`toMs` carry the span, so
  // `.months`/`.years` read real calendar months rather than 30-day blocks.
  if (op === "-" && left.kind === "date" && right.kind === "date") {
    return spanDuration(dateToUtcDate(right).getTime(), dateToUtcDate(left).getTime());
  }

  if (op === "+") return errorValue("+ expects number+number, text+text, or date+duration");
  if (op === "-") return errorValue("- expects number+number, date-date, or date+duration");
  return errorValue(`${op} expects number operands`);
}

/** `sum(children, expr)`, `avg(children, expr)`, `count(children)` (§8.4). The first
 *  argument must be the bare `children` keyword, and the expression runs once per child
 *  in that child's own field context — which is why a rollup cannot be a value-only
 *  handler like the finance functions. */
function evalRollup(
  name: "sum" | "avg" | "count",
  args: readonly Ast[],
  ctx: EvaluationContext,
  visited: readonly string[],
): FormulaValue {
  const first = args[0];
  if (!first || first.kind !== "field" || first.name !== "children") {
    return errorValue(`${name} expects \`children\` as its first argument`);
  }
  if (!ctx.childFields) return errorValue(`${name} is not available here (no child blocks)`);
  const readers = ctx.childFields();
  if (name === "count") {
    return args.length === 1 ? numberValue(readers.length) : errorValue("count expects 1 argument (children)");
  }
  if (args.length !== 2) return errorValue(`${name} expects 2 arguments (children, expression)`);
  const values: FormulaValue[] = [];
  for (const childField of readers) {
    values.push(evalAst(args[1], { ...ctx, field: childField }, visited));
  }
  // sum/avg follow the engine's sum/skip semantics; `count` never skips (statistics.rs).
  return reduceChildValues(name, values);
}

function evalCall(name: string, args: readonly Ast[], ctx: EvaluationContext, visited: readonly string[]): FormulaValue {
  if (name === "if") {
    if (args.length !== 3) return errorValue("if expects 3 arguments");
    const condition = evalAst(args[0], ctx, visited);
    if (isErrorValue(condition)) return condition;
    if (condition.kind !== "boolean") return errorValue("if condition expects boolean");
    return evalAst(condition.value ? args[1] : args[2], ctx, visited);
  }
  if (name === "isEmpty") {
    if (args.length !== 1) return errorValue("isEmpty expects 1 argument");
    const evaluated = evalArgs(args, ctx, visited);
    return Array.isArray(evaluated) ? isEmpty(evaluated[0]) : evaluated;
  }
  if (name === "now" || name === "today") {
    if (args.length !== 0) return errorValue(`${name} expects 0 arguments`);
    return name === "now" ? dateValueFromDate(ctx.now, true) : dateValueFromDate(ctx.now, false);
  }
  if (FINANCE_FUNCTIONS.has(name)) {
    // §9.5: the handlers take evaluated values; argument evaluation (and its
    // error propagation) stays here, next to `if`/`isEmpty` above.
    const evaluated = evalArgs(args, ctx, visited);
    return Array.isArray(evaluated) ? applyFinanceFunction(name, evaluated) : evaluated;
  }
  if (name === "lookup") {
    // §8.2: like the finance handlers, the arguments are evaluated here; the records
    // it may match come from the context (a sheet supplies its rows). `visited` travels
    // with the call so a lookup that reads another block's formula joins the DAG (§9.6),
    // and `ctx.field` lets a `"before"`/`"after"` lookup read THIS block's own date (§9.3).
    const evaluated = evalArgs(args, ctx, visited);
    if (!Array.isArray(evaluated)) return evaluated;
    return applyLookup(evaluated, ctx.lookupRows, visited, (name) => evalField(name, ctx));
  }
  if (name === "rate") {
    // §9.11: the rate comes from dated `#ExchangeRate` records, through the same source
    // `lookup` reads. A context with no source is an honest error, never a zero rate.
    const evaluated = evalArgs(args, ctx, visited);
    return Array.isArray(evaluated) ? applyRate(evaluated, ctx.lookupRows, visited) : evaluated;
  }
  if (name === "sum" || name === "avg" || name === "count") return evalRollup(name, args, ctx, visited);
  return errorValue(`Unknown function ${name}`);
}

function evalMember(object: Ast, name: string, args: readonly Ast[] | null, ctx: EvaluationContext, visited: readonly string[]): FormulaValue {
  const target = evalAst(object, ctx, visited);
  if (isErrorValue(target)) return target;
  const evaluatedArgs = args == null ? null : evalArgs(args, ctx, visited);
  if (evaluatedArgs != null && !Array.isArray(evaluatedArgs)) return evaluatedArgs;
  const members = MEMBER_TABLE[target.kind];
  const handler = members && Object.prototype.hasOwnProperty.call(members, name) ? members[name] : undefined;
  if (!handler) return errorValue(`Unknown ${args == null ? "property" : "method"} ${name} for ${typeName(target)}`);
  return handler(target, evaluatedArgs, ctx);
}

/** I-22 (master b61bb9d25303): total evaluation nesting, counting every
 *  formula a formula references. Malformed or hostile imported Markdown could
 *  chain references to formulas nested up to the parser's 1024-level cap,
 *  overflow the JS stack and throw out of rendering; past this bound the cell
 *  shows an error value instead. 128 is master's bound (parity); the iterative
 *  left spine keeps long sums from counting. */
export const MAX_FORMULA_EVAL_DEPTH = 128;
let evalDepth = 0;

function evalAst(ast: Ast, ctx: EvaluationContext, visited: readonly string[]): FormulaValue {
  if (evalDepth >= MAX_FORMULA_EVAL_DEPTH) return errorValue(`Formula depth exceeds ${MAX_FORMULA_EVAL_DEPTH}`);
  evalDepth++;
  try {
    switch (ast.kind) {
      case "literal":
        if (typeof ast.value === "string") return textValue(ast.value);
        if (typeof ast.value === "number") return numberValue(ast.value);
        if (typeof ast.value === "boolean") return booleanValue(ast.value);
        return nullValue();
      case "field":
        return evalField(ast.name, ctx);
      case "formulaRef":
        return evalFormulaRef(ast.name, ctx, visited);
      case "unary":
        return evalUnary(ast.op, ast.expr, ctx, visited);
      case "binary":
        // Binary operators are left-associative. Walk the left spine iteratively:
        // a normal 5000-cell sum must not consume 5000 JS stack frames.
        {
          const spine: Extract<Ast, { kind: "binary" }>[] = [];
          let cursor: Ast = ast;
          while (cursor.kind === "binary") {
            spine.push(cursor);
            cursor = cursor.left;
          }
          let value = evalAst(cursor, ctx, visited);
          for (let i = spine.length - 1; i >= 0; i--) {
            value = evalBinary(spine[i].op, value, spine[i].right, ctx, visited);
          }
          return value;
        }
      case "call":
        return evalCall(ast.name, ast.args, ctx, visited);
      case "member":
        return evalMember(ast.object, ast.name, ast.args, ctx, visited);
    }
  } finally {
    evalDepth--;
  }
}

/** Evaluate one formula AST. Cost: O(AST nodes plus unique referenced formula ASTs);
 * long left-associative chains use an iterative walk, while excessive formula
 * or reference nesting returns a FormulaErrorValue. Callers need no stack budget. */
/** Evaluate one parsed formula. `chain` seeds the dependency chain: a caller that
 *  re-enters the evaluator from outside (a lookup edge into another block, §9.6) passes
 *  the already-visited `blockId::name` entries so the cycle is caught rather than
 *  re-entered. */
export function evaluate(ast: Ast, ctx: FormulaEvalContext, chain: readonly string[] = []): FormulaValue {
  // The one place the clock enters the evaluator: everything below reads
  // `ctx.now` in the calendar frame, never the caller's instant.
  return evalAst(ast, { ...ctx, now: wallClockAsCalendarDate(ctx.now), memo: new Map() }, chain);
}

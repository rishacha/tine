import { describe, expect, it } from "vitest";
import { evaluate } from "./eval";
import { parseFormula, type Ast, type BinaryOp } from "./parser";
import {
  booleanValue,
  errorValue,
  nullValue,
  numberValue,
  parseDateValue,
  textValue,
  type FormulaValue,
} from "./value";

function parseOk(src: string): Ast {
  const result = parseFormula(src);
  expect(result.ok, result.ok ? "" : result.error.message).toBe(true);
  if (!result.ok) throw new Error(result.error.message);
  return result.ast;
}

function dateValue(source: string): FormulaValue {
  const parsed = parseDateValue(source);
  if (!parsed) throw new Error(`Bad date fixture ${source}`);
  return parsed;
}

function evalExpr(src: string, fields: Record<string, FormulaValue> = {}, formulas: Record<string, Ast> = {}, now = new Date(2026, 0, 15, 12, 34)): FormulaValue {
  return evaluate(parseOk(src), {
    field: (name) => fields[name] ?? errorValue(`Missing field ${name}`),
    formulaAst: (name) => formulas[name] ?? null,
    now,
  });
}

it("evaluates a benign 5000-term formula without stack overflow", () => {
  expect(evalExpr(Array(5000).fill("1").join("+"))).toEqual(numberValue(5000));
});

it("bounds hostile nested formula references", () => {
  const formulas: Record<string, Ast> = {};
  for (let i = 0; i < 5000; i++) formulas[`f${i}`] = { kind: "formulaRef", name: `f${i + 1}` };
  expect(evalExpr("formula.f0", {}, formulas)).toMatchObject({ kind: "error" });
});

it("I-22: hostile deep formulas chained by reference return an error value instead of overflowing the stack", () => {
  const formulas: Record<string, Ast> = { f120: parseOk("1") };
  for (let i = 0; i < 120; i++) formulas[`f${i}`] = parseOk("-".repeat(900) + `formula.f${i + 1}`);
  expect(evalExpr("formula.f0", {}, formulas)).toEqual(errorValue("Formula depth exceeds 128"));
});

it("I-22: the deepest formula the parser accepts fails closed at master's 128 bound; ordinary nesting evaluates", () => {
  expect(evalExpr("formula.deep", {}, { deep: parseOk("-".repeat(1024) + "7") })).toEqual(errorValue("Formula depth exceeds 128"));
  expect(evalExpr("-".repeat(100) + "7")).toEqual(numberValue(7));
  expect(evalExpr("1+(".repeat(60) + "1" + ")".repeat(60))).toEqual(numberValue(61));
  const chain: Record<string, Ast> = { f20: parseOk("2") };
  for (let i = 0; i < 20; i++) chain[`f${i}`] = parseOk(`formula.f${i + 1} + 0`);
  expect(evalExpr("formula.f0", {}, chain)).toEqual(numberValue(2));
});

function binaryAst(op: BinaryOp): Ast {
  return { kind: "binary", op, left: { kind: "field", name: "left" }, right: { kind: "field", name: "right" } };
}

describe("formula evaluator", () => {
  it("covers the binary coercion matrix", () => {
    const values: Record<string, FormulaValue> = {
      text: textValue("b"),
      number: numberValue(2),
      boolean: booleanValue(true),
      date: dateValue("2026-01-10"),
      duration: { kind: "duration", n: 1, unit: "d" },
      list: { kind: "list", values: [numberValue(2)] },
      null: nullValue(),
    };
    const ops: BinaryOp[] = ["+", "-", "*", "/", "%", "<", "<=", ">", ">=", "==", "!=", "&&", "||"];
    const comparable = new Set(["text", "number", "boolean", "date"]);

    const shouldSucceed = (op: BinaryOp, left: string, right: string): boolean => {
      if (op === "==" || op === "!=") return true;
      if (op === "+" && ((left === "number" && right === "number") || (left === "text" && right === "text") || (left === "date" && right === "duration"))) return true;
      if (op === "-" && ((left === "number" && right === "number") || (left === "date" && right === "duration") || (left === "date" && right === "date"))) return true;
      if ((op === "*" || op === "/" || op === "%") && left === "number" && right === "number") return true;
      if ((op === "<" || op === "<=" || op === ">" || op === ">=") && left === right && comparable.has(left)) return true;
      if (op === "&&" && left === "boolean" && right === "boolean") return true;
      if (op === "||" && left === "boolean") return true;
      return false;
    };

    for (const op of ops) {
      for (const [leftKind, left] of Object.entries(values)) {
        for (const [rightKind, right] of Object.entries(values)) {
          const result = evaluate(binaryAst(op), {
            field: (name) => name === "left" ? left : right,
            formulaAst: () => null,
            now: new Date(2026, 0, 15),
          });
          expect(result.kind === "error", `${op} ${leftKind}/${rightKind}`).toBe(!shouldSucceed(op, leftKind, rightKind));
        }
      }
    }
  });

  it("evaluates strict operators and logical short-circuiting", () => {
    expect(evalExpr('"a" + "b"')).toEqual(textValue("ab"));
    expect(evalExpr("1 + 2 * 3")).toEqual(numberValue(7));
    expect(evalExpr('"1" + 2').kind).toBe("error");
    expect(evalExpr("false && missing")).toEqual(booleanValue(false));
    expect(evalExpr("true || missing")).toEqual(booleanValue(true));
    expect(evalExpr("true && 1").kind).toBe("error");
    expect(evalExpr("1 || true").kind).toBe("error");
    expect(evalExpr("!false")).toEqual(booleanValue(true));
    expect(evalExpr("-2")).toEqual(numberValue(-2));
  });

  it("implements every free function with arity and type errors", () => {
    expect(evalExpr('if(true, "yes", missing)')).toEqual(textValue("yes"));
    expect(evalExpr('if(false, missing, "no")')).toEqual(textValue("no"));
    expect(evalExpr("if(1, 2, 3)").kind).toBe("error");
    expect(evalExpr("if(true, 1)").kind).toBe("error");
    expect(evalExpr("isEmpty(null)")).toEqual(booleanValue(true));
    expect(evalExpr('isEmpty("")')).toEqual(booleanValue(true));
    expect(evalExpr("isEmpty(items)", { items: { kind: "list", values: [] } })).toEqual(booleanValue(true));
    expect(evalExpr("isEmpty(1)")).toEqual(booleanValue(false));
    expect(evalExpr("isEmpty()").kind).toBe("error");
    expect(evalExpr('now().format("YYYY-MM-DD HH:mm")')).toEqual(textValue("2026-01-15 12:34"));
    expect(evalExpr('today().format("YYYY-MM-DD HH:mm")')).toEqual(textValue("2026-01-15 00:00"));
    expect(evalExpr("now(1)").kind).toBe("error");
    expect(evalExpr("nope()")).toEqual(errorValue("Unknown function nope"));
  });

  it("implements text, number, date, and list stdlib members", () => {
    expect(evalExpr('"Hello".contains("ell")')).toEqual(booleanValue(true));
    expect(evalExpr('"Hello".lower()')).toEqual(textValue("hello"));
    expect(evalExpr('"  Hello  ".trim()')).toEqual(textValue("Hello"));
    expect(evalExpr('"banana".replace("na", "NA")')).toEqual(textValue("baNAna"));
    expect(evalExpr('"abc".length')).toEqual(numberValue(3));
    expect(evalExpr('"abc".contains(1)').kind).toBe("error");
    expect(evalExpr('"abc".lower(1)').kind).toBe("error");

    expect(evalExpr("(2.6).round()")).toEqual(numberValue(3));
    expect(evalExpr("(2.6).floor()")).toEqual(numberValue(2));
    expect(evalExpr("(2.1).ceil()")).toEqual(numberValue(3));
    expect(evalExpr("(-2.1).abs()")).toEqual(numberValue(2.1));
    expect(evalExpr("(2).toFixed(2)")).toEqual(textValue("2.00"));
    expect(evalExpr("(2).round(1)").kind).toBe("error");
    expect(evalExpr('(2).toFixed("x")').kind).toBe("error");

    const d = dateValue("2026-03-04 05:06");
    expect(evalExpr('d.format("YYYY/MM/DD HH:mm")', { d })).toEqual(textValue("2026/03/04 05:06"));
    expect(evalExpr("d.relative()", { d }, {}, new Date(2026, 2, 1))).toEqual(textValue("in 3d"));
    expect(evalExpr("d.year", { d })).toEqual(numberValue(2026));
    expect(evalExpr("d.month", { d })).toEqual(numberValue(3));
    expect(evalExpr("d.day", { d })).toEqual(numberValue(4));
    expect(evalExpr("d.format()", { d }).kind).toBe("error");
    expect(evalExpr("d.format(1)", { d }).kind).toBe("error");

    const items: FormulaValue = { kind: "list", values: [textValue("a"), numberValue(2), nullValue()] };
    expect(evalExpr("items.length", { items })).toEqual(numberValue(3));
    expect(evalExpr('items.join("|")', { items })).toEqual(textValue("a|2|"));
    expect(evalExpr("items.contains(2)", { items })).toEqual(booleanValue(true));
    expect(evalExpr("items.join()", { items }).kind).toBe("error");
    expect(evalExpr("items.join(1)", { items }).kind).toBe("error");
    expect(evalExpr('"x".nope()')).toEqual(errorValue("Unknown method nope for text"));
  });

  it("propagates first errors left-to-right", () => {
    expect(evalExpr("a + b", { a: errorValue("left"), b: errorValue("right") })).toEqual(errorValue("left"));
    expect(evalExpr("a + b", { a: numberValue(1), b: errorValue("right") })).toEqual(errorValue("right"));
    expect(evalExpr("isEmpty(a)", { a: errorValue("arg") })).toEqual(errorValue("arg"));
    expect(evalExpr("a.contains(b)", { a: errorValue("target"), b: errorValue("arg") })).toEqual(errorValue("target"));
    expect(evalExpr("if(a, 1, 2)", { a: errorValue("condition") })).toEqual(errorValue("condition"));

    const listError = evaluate(binaryAst("=="), {
      field: (name) => name === "left" ? { kind: "list", values: [errorValue("nested")] } : { kind: "list", values: [numberValue(1)] },
      formulaAst: () => null,
      now: new Date(2026, 0, 15),
    });
    expect(listError).toEqual(errorValue("nested"));
  });

  it("does date comparisons and duration arithmetic with month-end clamping", () => {
    expect(evalExpr('d + "7d"', { d: dateValue("2026-01-10") })).toEqual(dateValue("2026-01-17"));
    expect(evalExpr('d - "2w"', { d: dateValue("2026-01-31") })).toEqual(dateValue("2026-01-17"));
    expect(evalExpr('d + "1M"', { d: dateValue("2026-01-31") })).toEqual(dateValue("2026-02-28"));
    expect(evalExpr('d + "1M"', { d: dateValue("2024-01-31") })).toEqual(dateValue("2024-02-29"));
    expect(evalExpr('d + "1y"', { d: dateValue("2024-02-29") })).toEqual(dateValue("2025-02-28"));
    expect(evalExpr("start < end", { start: dateValue("2026-01-01"), end: dateValue("2026-01-02") })).toEqual(booleanValue(true));
    expect(evalExpr('d + "soon"', { d: dateValue("2026-01-10") }).kind).toBe("error");
  });

  it("detects formula cycles and names the chain", () => {
    const self = { a: parseOk("formula.a") };
    expect(evalExpr("formula.a", {}, self)).toEqual(errorValue("Formula cycle: a -> a"));

    const two = { a: parseOk("formula.b"), b: parseOk("formula.a") };
    expect(evalExpr("formula.a", {}, two)).toEqual(errorValue("Formula cycle: a -> b -> a"));

    const three = { a: parseOk("formula.b"), b: parseOk("formula.c"), c: parseOk("formula.a") };
    expect(evalExpr("formula.a", {}, three)).toEqual(errorValue("Formula cycle: a -> b -> c -> a"));
  });

  it("derives now and today only from the injected context time", () => {
    expect(evalExpr('now().format("YYYY-MM-DD HH:mm")', {}, {}, new Date(2030, 5, 1, 1, 2))).toEqual(textValue("2030-06-01 01:02"));
    expect(evalExpr('today().format("YYYY-MM-DD HH:mm")', {}, {}, new Date(2030, 5, 1, 23, 59))).toEqual(textValue("2030-06-01 00:00"));
  });
});

// I-22: evaluation costs unique references, not their fan-out (eval.ts).
it("memoizes an acyclic formula DAG per evaluation and forgets it between rows", () => {
  const formulas: Record<string, Ast> = { f0: parseOk("qty") };
  for (let i = 1; i <= 16; i++) formulas[`f${i}`] = parseOk(`formula.f${i - 1} + formula.f${i - 1}`);
  let reads = 0, qty = 2;
  const ctx = { field: () => { reads++; return numberValue(qty); }, formulaAst: (name: string) => formulas[name] ?? null, now: new Date() };
  expect(evaluate(parseOk("formula.f16"), ctx)).toEqual(numberValue(131072));
  expect(reads).toBe(1);
  qty = 3;
  expect(evaluate(parseOk("formula.f16"), ctx)).toEqual(numberValue(196608));
  expect(reads).toBe(2);
});
it.each(["__proto__", "constructor", "hasOwnProperty", "toString"])("rejects inherited formula member %s as a cell error", (member) => {
  expect(evalExpr(`'x'.${member}()`)).toMatchObject({ kind: "error" });
});

// §9.5 finance functions (plan task 2.5): reachable through the ordinary call path.
it("evaluates the finance functions and reports bad arguments as values", () => {
  expect(evalExpr("pow(2, 10)")).toEqual(numberValue(1024));
  expect(evalExpr("sln(1000, 100, 5)")).toEqual(numberValue(180));
  expect(evalExpr("sln(cost, 0, life)", { cost: numberValue(600), life: numberValue(3) })).toEqual(numberValue(200));
  expect(evalExpr("round(1.005, 2)")).toEqual(numberValue(1.01));
  expect(evalExpr("round(1234.5, -2)")).toEqual(numberValue(1200));
  expect(evalExpr("pow(2, 3) + round(1.4)", {})).toEqual(numberValue(9));
  expect(evalExpr("sln(1, 2)")).toEqual(errorValue("sln expects 3 arguments"));
  expect(evalExpr("pow(1, 2, 3)")).toEqual(errorValue("pow expects 2 arguments"));
  expect(evalExpr("sln(1, 0, 0)")).toEqual(errorValue("sln expects a non-zero life"));
  expect(evalExpr("pow(base, 3)", { base: textValue("2") })).toEqual(errorValue("pow argument 1 expects number"));
});

it("coalesce takes the first non-null value and never swallows an error", () => {
  // The §9.7 shape: a property with nothing in it defaults to 0.
  expect(evalExpr("coalesce(blank, 0)", { blank: nullValue() })).toEqual(numberValue(0));
  expect(evalExpr("coalesce(blank, other, 0)", { blank: nullValue(), other: numberValue(7) })).toEqual(numberValue(7));
  expect(evalExpr("coalesce(zero, 5)", { zero: numberValue(0) })).toEqual(numberValue(0));
  // This harness models an absent field as an error, and coalesce surfaces it (§9.6).
  expect(evalExpr("coalesce(blank, 0)")).toEqual(errorValue("Missing field blank"));
});

describe("duration: two dates subtract to a duration with exact accessors (phase 2.1)", () => {
  const fields = {
    jan1: dateValue("2026-01-01"),
    jan15: dateValue("2026-01-15"),
    feb14: dateValue("2026-02-14"),
    feb15: dateValue("2026-02-15"),
    feb15_2024: dateValue("2024-02-15"),
    jan15_2024: dateValue("2024-01-15"),
    t1130: dateValue("2026-01-15 11:30"),
    t1200: dateValue("2026-01-15 12:00"),
  };

  it("days is the whole-day span, signed", () => {
    expect(evalExpr("(jan15 - jan1).days", fields)).toEqual(numberValue(14));
    expect(evalExpr("(jan1 - jan15).days", fields)).toEqual(numberValue(-14));
  });

  it("minutes reads a timed span exactly", () => {
    expect(evalExpr("(t1200 - t1130).minutes", fields)).toEqual(numberValue(30));
    expect(evalExpr("(t1200 - t1130).hours", fields)).toEqual(numberValue(0));
  });

  it("months are real calendar months, not 30-day blocks", () => {
    // 15 Jan 2024 -> 15 Jan 2026: two whole calendar years.
    expect(evalExpr("(jan15 - jan15_2024).months", fields)).toEqual(numberValue(24));
    // 15 Jan -> 14 Feb is a partial month (day 14 < 15): 0 whole months.
    expect(evalExpr("(feb14 - jan15).months", fields)).toEqual(numberValue(0));
    // 15 Jan -> 15 Feb is one whole month, sign included.
    expect(evalExpr("(jan15 - feb15).months", fields)).toEqual(numberValue(-1));
    expect(evalExpr("(feb15 - jan15).months", fields)).toEqual(numberValue(1));
  });

  it("years are whole calendar years", () => {
    expect(evalExpr("(jan15 - jan15_2024).years", fields)).toEqual(numberValue(2));
    // 15 Feb 2024 -> 15 Jan 2026 is 23 months: one whole year.
    expect(evalExpr("(jan15 - feb15_2024).years", fields)).toEqual(numberValue(1));
  });

  it("equal spans compare equal; different spans do not", () => {
    expect(evalExpr("(jan15 - jan1) == (jan15 - jan1)", fields)).toEqual(booleanValue(true));
    expect(evalExpr("(jan15 - jan1) == (jan15 - feb15)", fields)).toEqual(booleanValue(false));
  });

  it("subtracting a duration from a date still yields a date", () => {
    // date - duration (a literal 1d parsed from text) is unchanged by this work.
    expect(evalExpr("jan15 - txt", { ...fields, txt: textValue("1d") })).toEqual(dateValue("2026-01-14"));
  });
});


describe("lookup resolves against the context's records (phase 2.2)", () => {
  const priceRows = () => [
    {
      tags: () => ["Price"],
      field: (name: string): FormulaValue =>
        name === "ticker" ? textValue("AAPL") : name === "price" ? numberValue(248.13) : nullValue(),
    },
  ];

  it("resolves a value from another record carrying the tag", () => {
    const value = evaluate(parseOk('lookup("Price", "ticker", ticker, "price")'), {
      field: (name) => (name === "ticker" ? textValue("AAPL") : errorValue(`Missing field ${name}`)),
      formulaAst: () => null,
      now: new Date(2026, 0, 15),
      lookupRows: priceRows,
    });
    expect(value).toEqual(numberValue(248.13));
  });

  it("is an error, not an empty answer, when the context has no lookup data", () => {
    const value = evaluate(parseOk('lookup("Price", "ticker", ticker, "price")'), {
      field: () => textValue("AAPL"),
      formulaAst: () => null,
      now: new Date(2026, 0, 15),
    });
    expect(value.kind).toBe("error");
  });
});



describe("rollups over child blocks (phase 2.3)", () => {
  const children = [
    { sets: 4, reps: 8, weight: 100 },
    { sets: 3, reps: 10, weight: 80 },
  ];
  const childFields = () =>
    children.map((c) => (name: string): FormulaValue => {
      const value = (c as Record<string, unknown>)[name];
      return typeof value === "number" ? numberValue(value) : nullValue();
    });

  it("sums an expression over the children", () => {
    const value = evaluate(parseOk("sum(children, sets * reps * weight)"), {
      field: () => errorValue("no own fields"),
      formulaAst: () => null,
      now: new Date(2026, 0, 15),
      childFields,
    });
    expect(value).toEqual(numberValue(4 * 8 * 100 + 3 * 10 * 80));
  });

  it("counts the children", () => {
    const value = evaluate(parseOk("count(children)"), {
      field: () => errorValue("no own fields"),
      formulaAst: () => null,
      now: new Date(2026, 0, 15),
      childFields,
    });
    expect(value).toEqual(numberValue(2));
  });

  it("errors when the context exposes no child blocks, never a false zero", () => {
    const value = evaluate(parseOk("sum(children, 1)"), {
      field: () => errorValue("no own fields"),
      formulaAst: () => null,
      now: new Date(2026, 0, 15),
    });
    expect(value.kind).toBe("error");
  });

  it("requires the bare `children` keyword as the first argument", () => {
    const ctx = {
      field: () => numberValue(1),
      formulaAst: () => null,
      now: new Date(2026, 0, 15),
      childFields,
    };
    expect(evaluate(parseOk("sum(sets, 1)"), ctx).kind).toBe("error");
  });

  it("skips a child that has no numeric value and discloses the count (§9.4)", () => {
    // Three children, one with no `reps`: the engine's rule is skip-and-count, and the
    // count rides the value so the cell can say so beside the number.
    const rows: Record<string, number | null>[] = [{ reps: 8 }, { reps: null }, { reps: 10 }];
    const value = evaluate(parseOk("sum(children, reps)"), {
      field: () => errorValue("no own fields"),
      formulaAst: () => null,
      now: new Date(2026, 0, 15),
      childFields: () => rows.map((row) => (name: string) =>
        typeof row[name] === "number" ? numberValue(row[name] as number) : nullValue()),
    });
    expect(value).toEqual({ kind: "number", value: 18, disclosure: { skipped: 1 } });
  });

  it("is a visible error, never a zero, when no child has a number", () => {
    const value = evaluate(parseOk("avg(children, reps)"), {
      field: () => errorValue("no own fields"),
      formulaAst: () => null,
      now: new Date(2026, 0, 15),
      childFields: () => [() => nullValue(), () => textValue("rest day")],
    });
    expect(value.kind).toBe("error");
  });
});

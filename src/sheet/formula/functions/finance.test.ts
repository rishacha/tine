/** Unit tests for the §9.5 finance helpers (plan task 2.5). The handlers are pure
 *  and total, so every case is a direct call: no document, no clock, no render. */
import { describe, expect, it } from "vitest";
import { errorValue, nullValue, numberValue, textValue } from "../value";
import { FINANCE_FUNCTIONS, applyFinanceFunction, financeCoalesce, financeRound } from "./finance";

const num = numberValue;

describe("the §9.5 finance function table", () => {
  it("routes exactly the four documented names", () => {
    expect([...FINANCE_FUNCTIONS].sort()).toEqual(["coalesce", "pow", "round", "sln"]);
  });

  it("ends an unknown name with an error value rather than throwing", () => {
    expect(applyFinanceFunction("nope", [])).toEqual(errorValue("Unknown function nope"));
  });
});

describe("sln (straight-line depreciation)", () => {
  it("spreads cost less salvage over the life", () => {
    expect(applyFinanceFunction("sln", [num(1000), num(100), num(5)])).toEqual(num(180));
    expect(applyFinanceFunction("sln", [num(1000), num(0), num(4)])).toEqual(num(250));
    expect(applyFinanceFunction("sln", [num(600), num(0), num(3)])).toEqual(num(200));
  });

  it("rejects a zero life, the wrong arity, and non-numbers", () => {
    expect(applyFinanceFunction("sln", [num(1000), num(0), num(0)])).toEqual(errorValue("sln expects a non-zero life"));
    expect(applyFinanceFunction("sln", [num(1), num(2)])).toEqual(errorValue("sln expects 3 arguments"));
    expect(applyFinanceFunction("sln", [textValue("1000"), num(0), num(5)])).toEqual(errorValue("sln argument 1 expects number"));
  });

  it("never returns a non-finite number", () => {
    expect(applyFinanceFunction("sln", [num(1e308), num(-1e308), num(2)]).kind).toBe("error");
  });
});

describe("pow", () => {
  it("raises a base to an exponent", () => {
    expect(applyFinanceFunction("pow", [num(2), num(10)])).toEqual(num(1024));
    expect(applyFinanceFunction("pow", [num(1.01), num(12)])).toEqual(num(1.01 ** 12));
    expect(applyFinanceFunction("pow", [num(2), num(-1)])).toEqual(num(0.5));
  });

  it("rejects arity and type mistakes", () => {
    expect(applyFinanceFunction("pow", [num(2)])).toEqual(errorValue("pow expects 2 arguments"));
    expect(applyFinanceFunction("pow", [textValue("2"), num(3)])).toEqual(errorValue("pow argument 1 expects number"));
  });

  it("makes a NaN or infinite result an error value, not a NaN cell", () => {
    expect(applyFinanceFunction("pow", [num(-1), num(0.5)])).toEqual(errorValue("pow result is not a finite number"));
    expect(applyFinanceFunction("pow", [num(1e308), num(2)])).toEqual(errorValue("pow result is not a finite number"));
  });
});

describe("coalesce", () => {
  it("returns the first value that is not null", () => {
    expect(financeCoalesce([nullValue(), num(5)])).toEqual(num(5));
    expect(financeCoalesce([nullValue(), nullValue(), textValue("x")])).toEqual(textValue("x"));
  });

  it("treats 0 and empty text as values", () => {
    expect(financeCoalesce([num(0), num(5)])).toEqual(num(0));
    expect(financeCoalesce([textValue(""), num(5)])).toEqual(textValue(""));
  });

  it("stays null when every argument is null", () => {
    expect(financeCoalesce([nullValue(), nullValue()])).toEqual(nullValue());
  });

  it("surfaces an error instead of masking it with a later default", () => {
    expect(financeCoalesce([errorValue("boom"), num(5)])).toEqual(errorValue("boom"));
  });

  it("rejects an empty argument list", () => {
    expect(financeCoalesce([])).toEqual(errorValue("coalesce expects at least 1 argument"));
  });
});

describe("round", () => {
  it("corrects binary drift before rounding", () => {
    expect(financeRound([num(1.005), num(2)])).toEqual(num(1.01));
    expect(financeRound([num(2.675), num(2)])).toEqual(num(2.68));
    expect(financeRound([num(0.1 + 0.2), num(2)])).toEqual(num(0.3));
  });

  it("defaults to whole numbers when given one argument", () => {
    expect(financeRound([num(1.4)])).toEqual(num(1));
    expect(financeRound([num(2.5)])).toEqual(num(3));
    expect(financeRound([num(-1.5)])).toEqual(num(-1));
  });

  it("rounds to tens and hundreds for negative places, exactly", () => {
    expect(financeRound([num(1234.5), num(-2)])).toEqual(num(1200));
    expect(financeRound([num(1250), num(-2)])).toEqual(num(1300));
    expect(financeRound([num(12.345), num(-1)])).toEqual(num(10));
  });

  it("rejects fractional places, wild places, arity and types", () => {
    expect(financeRound([num(1), num(1.5)])).toEqual(errorValue("round expects a whole number of places"));
    expect(financeRound([num(1), num(200)])).toEqual(errorValue("round expects places between -100 and 100"));
    expect(financeRound([])).toEqual(errorValue("round expects 1 or 2 arguments"));
    expect(financeRound([num(1), num(2), num(3)])).toEqual(errorValue("round expects 1 or 2 arguments"));
    expect(financeRound([textValue("1"), num(2)])).toEqual(errorValue("round argument 1 expects number"));
  });

  it("reports an overflowing scale as an error value", () => {
    expect(financeRound([num(1e308), num(2)])).toEqual(errorValue("round result is not a finite number"));
  });
});

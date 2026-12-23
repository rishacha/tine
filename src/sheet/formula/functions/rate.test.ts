import { describe, expect, it } from "vitest";
import { applyRate } from "./rate";
import type { LookupRow, LookupSource } from "./lookup";
import { parseDateValue, dateToUtcDate, numberValue, textValue, type FormulaValue } from "../value";

/** One `#ExchangeRate` record as a lookup row. */
function rateRow(from: string, to: string, rate: number | string | null, asOf: string | null, tags = ["ExchangeRate"]): LookupRow {
  return {
    tags: () => tags,
    field: (name: string): FormulaValue => {
      if (name === "from") return textValue(from);
      if (name === "to") return textValue(to);
      if (name === "as_of") { const d = asOf ? parseDateValue(asOf) : null; return d ?? textValue(""); }
      if (name === "rate") return typeof rate === "number" ? numberValue(rate) : textValue(rate ?? "");
      return textValue("");
    },
  };
}

const source = (...rows: LookupRow[]): LookupSource => () => rows;
const rateValue = (from: string, to: string, asOf?: FormulaValue) =>
  applyRate(asOf ? [textValue(from), textValue(to), asOf] : [textValue(from), textValue(to)], source(
    rateRow("EUR", "USD", 1.05, "2026-01-01"),
    rateRow("EUR", "USD", 1.0532, "2026-12-14"),
    rateRow("EUR", "USD", 1.09, "2027-06-01"), // in the future for most of these
    rateRow("USD", "EUR", 0.95, "2026-12-14"),
  ));

const dateArg = (source: string): FormulaValue => {
  const parsed = parseDateValue(source);
  if (!parsed) throw new Error(`bad fixture ${source}`);
  return parsed;
};

describe("rate(from, to [, as_of]) over #ExchangeRate (phase 2.4, §9.11)", () => {
  it("selects the record in effect on the requested date, not the latest one", () => {
    expect(rateValue("EUR", "USD", dateArg("2026-06-01"))).toEqual(numberValue(1.05));
    expect(rateValue("EUR", "USD", dateArg("2026-12-31"))).toEqual(numberValue(1.0532));
  });

  it("ignores a record dated after the reference date", () => {
    // 2027-06-01 (1.09) exists but is not yet in effect.
    expect(rateValue("EUR", "USD", dateArg("2026-12-15"))).toEqual(numberValue(1.0532));
  });

  it("takes the latest rate when no as_of is given", () => {
    expect(rateValue("EUR", "USD")).toEqual(numberValue(1.09));
  });

  it("never inverts a missing pair, and never answers zero", () => {
    const value = rateValue("GBP", "USD", dateArg("2026-12-15"));
    expect(value.kind).toBe("error");
    expect((value as { message: string }).message).toContain("GBP/USD");
  });

  it("uses the pair's own direction", () => {
    expect(rateValue("USD", "EUR", dateArg("2026-12-14"))).toEqual(numberValue(0.95));
  });

  it("compares currencies case-insensitively and ignores a leading #", () => {
    expect(applyRate([textValue("#eur"), textValue("usd")], source(rateRow("EUR", "USD", 1.05, "2026-01-01"))))
      .toEqual(numberValue(1.05));
  });

  it("skips a record with no numeric rate or no date — it cannot answer", () => {
    const rows = source(rateRow("EUR", "USD", "n/a", "2026-12-14"));
    expect(applyRate([textValue("EUR"), textValue("USD")], rows).kind).toBe("error");
    const undated = source(rateRow("EUR", "USD", 1.05, null));
    expect(applyRate([textValue("EUR"), textValue("USD")], undated).kind).toBe("error");
  });

  it("breaks equal dates by source order, deterministically (ADR 0084)", () => {
    const rows = source(rateRow("EUR", "USD", 1.11, "2026-12-14"), rateRow("EUR", "USD", 1.22, "2026-12-14"));
    expect(applyRate([textValue("EUR"), textValue("USD")], rows)).toEqual(numberValue(1.11));
  });

  it("accepts an as_of as text or as a date value", () => {
    expect(rateValue("EUR", "USD", textValue("2026-06-01"))).toEqual(numberValue(1.05));
    expect(rateValue("EUR", "USD", dateArg("2026-06-01"))).toEqual(numberValue(1.05));
  });

  it("is an error, not a zero, when there is no source at all or a bad argument", () => {
    expect(applyRate([textValue("EUR"), textValue("USD")], undefined).kind).toBe("error");
    expect(applyRate([numberValue(1), textValue("USD")], source()).kind).toBe("error");
    expect(applyRate([textValue("EUR"), textValue("USD"), textValue("last tuesday")], source()).kind).toBe("error");
    expect(applyRate([textValue("EUR")], source()).kind).toBe("error");
  });

  it("reads the same date frame the rest of the engine does", () => {
    // Guards against a raw `new Date(text)` parse drifting from `dateToUtcDate`.
    const parsed = parseDateValue("2026-12-14")!;
    expect(dateToUtcDate(parsed).getTime()).toBe(Date.UTC(2026, 11, 14));
  });
});

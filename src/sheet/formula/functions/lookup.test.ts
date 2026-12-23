import { describe, expect, it } from "vitest";
import { applyLookup, type LookupRow, type LookupSource } from "./lookup";
import { nullValue, numberValue, parseDateValue, textValue, type FormulaValue } from "../value";

function record(tags: string[], fields: Record<string, FormulaValue>): LookupRow {
  return {
    tags: () => tags,
    field: (name) => fields[name] ?? nullValue(),
  };
}

const sourceOf = (rows: readonly LookupRow[]): LookupSource => () => rows;

function iso(source: string): FormulaValue {
  const parsed = parseDateValue(source);
  if (!parsed) throw new Error(`Bad date fixture ${source}`);
  return parsed;
}

describe("lookup(tag, key, value, returnKey [, dateKey])", () => {
  const prices = [
    record(["Price"], { ticker: textValue("AAPL"), price: numberValue(240), at: iso("2026-01-01") }),
    record(["Price"], { ticker: textValue("AAPL"), price: numberValue(248.13), at: iso("2026-01-10") }),
    record(["#Price"], { ticker: textValue("MSFT"), price: numberValue(410) }),
    record(["Other"], { ticker: textValue("AAPL"), price: numberValue(999) }),
  ];
  const rows = sourceOf(prices);

  it("returns the value of returnKey from a record carrying the tag", () => {
    expect(applyLookup([textValue("Price"), textValue("ticker"), textValue("MSFT"), textValue("price")], rows)).toEqual(numberValue(410));
  });

  it("matches the tag case-insensitively and ignoring a leading #, and never a record without it", () => {
    // Both spellings name the #Price records.
    expect(applyLookup([textValue("#price"), textValue("ticker"), textValue("MSFT"), textValue("price")], rows)).toEqual(numberValue(410));
    // The `Other` record shares the ticker but not the tag, so it can never be returned.
    expect(applyLookup([textValue("Nothing"), textValue("ticker"), textValue("AAPL"), textValue("price")], rows)).toEqual(nullValue());
  });

  it("with a dateKey prefers the most recent dated record", () => {
    expect(applyLookup([textValue("Price"), textValue("ticker"), textValue("AAPL"), textValue("price"), textValue("at")], rows)).toEqual(
      numberValue(248.13),
    );
  });

  it("skips an undated record when a dateKey orders the candidates", () => {
    // MSFT has no `at`, so it cannot be ordered: the answer is null, not a guess.
    expect(applyLookup([textValue("Price"), textValue("ticker"), textValue("MSFT"), textValue("price"), textValue("at")], rows)).toEqual(
      nullValue(),
    );
  });

  it("is an error, not an empty answer, when the context supplies no rows", () => {
    expect(applyLookup([textValue("Price"), textValue("ticker"), textValue("AAPL"), textValue("price")], undefined).kind).toBe("error");
  });

  describe('direction "before" / "after" (phase 2.9, §9.3)', () => {
    // A meter's readings, including the record asking the question: its own `at` is the
    // reference, so it can never be its own previous reading (§5.32).
    const readings = sourceOf([
      record(["MeterReading"], { meter: textValue("M1"), reading: numberValue(100), at: iso("2026-01-01") }),
      record(["MeterReading"], { meter: textValue("M1"), reading: numberValue(140), at: iso("2026-02-01") }),
      record(["MeterReading"], { meter: textValue("M1"), reading: numberValue(190), at: iso("2026-03-01") }),
      record(["MeterReading"], { meter: textValue("M2"), reading: numberValue(999), at: iso("2026-02-15") }),
    ]);
    const ask = (direction: string, own: FormulaValue, rows = readings) => applyLookup(
      [textValue("MeterReading"), textValue("meter"), textValue("M1"), textValue("reading"), textValue("at"), textValue(direction)],
      rows, [], () => own,
    );

    it('"before" gives the previous reading, excluding the current record itself', () => {
      const own = iso("2026-03-01"); // this block IS the March reading
      expect(ask("before", own)).toEqual(numberValue(140));
    });

    it('"after" gives the next reading', () => {
      expect(ask("after", iso("2026-01-01"))).toEqual(numberValue(140));
    });

    it("is null at the ends of the series, never a wrapped-around value", () => {
      expect(ask("before", iso("2026-01-01"))).toEqual(nullValue());
      expect(ask("after", iso("2026-03-01"))).toEqual(nullValue());
    });

    it("only matches the other meter's records when the key says so", () => {
      expect(applyLookup([textValue("MeterReading"), textValue("meter"), textValue("M2"), textValue("reading"),
        textValue("at"), textValue("before")], readings, [], () => iso("2026-03-01"))).toEqual(numberValue(999));
    });

    it('is an error, not a guess, when this block has no own date to compare against', () => {
      expect(ask("before", textValue("not a date")).kind).toBe("error");
      expect(applyLookup([textValue("MeterReading"), textValue("meter"), textValue("M1"), textValue("reading"),
        textValue("at"), textValue("before")], readings).kind).toBe("error");
    });

    it('demands a known direction, and refuses extra arguments', () => {
      expect(ask("sideways", iso("2026-03-01")).kind).toBe("error");
      expect(applyLookup([textValue("MeterReading"), textValue("meter"), textValue("M1"), textValue("reading"),
        textValue("at"), textValue("before"), textValue("extra")], readings).kind).toBe("error");
    });
  });

  it("checks arity and argument types", () => {
    expect(applyLookup([textValue("Price"), textValue("ticker"), textValue("AAPL")], rows).kind).toBe("error");
    expect(applyLookup([numberValue(1), textValue("ticker"), textValue("AAPL"), textValue("price")], rows).kind).toBe("error");
    expect(applyLookup([textValue("Price"), textValue("ticker"), textValue("AAPL"), textValue("price"), numberValue(5)], rows).kind).toBe("error");
  });

  it("is null when nothing matches, not a crash", () => {
    expect(applyLookup([textValue("Price"), textValue("nope"), textValue("x"), textValue("price")], rows)).toEqual(nullValue());
  });
});

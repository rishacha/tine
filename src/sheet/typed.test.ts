import { describe, expect, it } from "vitest";
import { isPlainDecimalNumber, parseIsoDateLike } from "./typed";

describe("typed sheet helpers", () => {
  it("accepts only plain decimal numbers", () => {
    expect(isPlainDecimalNumber("12")).toBe(true);
    expect(isPlainDecimalNumber("-3.5")).toBe(true);
    expect(isPlainDecimalNumber("+0.25")).toBe(true);
    expect(isPlainDecimalNumber("12abc")).toBe(false);
    expect(isPlainDecimalNumber("1e3")).toBe(false);
    expect(isPlainDecimalNumber(".5")).toBe(false);
    expect(isPlainDecimalNumber("")).toBe(false);
  });
});

describe("the one ISO date recognizer", () => {
  it("reads a whole date, an optional clock time, and optional seconds", () => {
    expect(parseIsoDateLike("2026-12-15")).toEqual({ y: 2026, m: 11, d: 15, time: null });
    expect(parseIsoDateLike(" 2026-12-15 07:40 ")).toEqual({ y: 2026, m: 11, d: 15, time: "07:40" });
    expect(parseIsoDateLike("2026-12-15T07:40")).toEqual({ y: 2026, m: 11, d: 15, time: "07:40" });
    // A record's timestamp is `YYYY-MM-DD HH:MM:SS` (`.plans/lifeos.md` §2.1).
    expect(parseIsoDateLike("2026-12-15 07:40:05")).toEqual({ y: 2026, m: 11, d: 15, time: "07:40:05" });
    expect(parseIsoDateLike("2026-12-15 07:40:05")?.time?.slice(0, 5)).toBe("07:40");
  });

  it("refuses what it cannot read whole, and impossible clock parts", () => {
    expect(parseIsoDateLike("2026-12-15 07:40:05 ")).not.toBeNull();
    expect(parseIsoDateLike("2026-12-15 07:40:05x")).toBeNull();
    expect(parseIsoDateLike("2026-12-15 07:40:65")).toBeNull();
    expect(parseIsoDateLike("2026-12-15 24:00")).toBeNull();
    expect(parseIsoDateLike("2026-02-31")).toBeNull();
    expect(parseIsoDateLike("2026-12-15 07")).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { decimalAdd, decimalExact, decimalSum } from "./decimal";

describe("exact-decimal money arithmetic (phase 2.7, §9.7)", () => {
  it("a sum of cents is the sum the entries name, not the nearest double", () => {
    // The failure this exists to prevent: 0.1 + 0.2 is 0.30000000000000004 in binary.
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(decimalAdd(0.1, 0.2)).toBe(0.3);
    expect(decimalSum([0.1, 0.2, 0.3, 0.4])).toBe(1);
  });

  it("adds a real ledger exactly", () => {
    const ledger = [8198.1, 2345.67, 0.01, 0.02, 1234567.89];
    expect(String(decimalSum(ledger))).toBe("1245111.69");
  });

  it("is exact where the floating-point accumulator visibly is not", () => {
    const ledger = [1.1, 2.2];
    expect(ledger.reduce((total, value) => total + value, 0)).toBe(3.3000000000000003);
    expect(decimalSum(ledger)).toBe(3.3);
  });

  it("keeps the sign and the magnitude of a refund", () => {
    expect(decimalSum([100.05, -0.05])).toBe(100);
    expect(decimalSum([-0.1, -0.2])).toBe(-0.3);
    expect(decimalSum([0.15, -0.15])).toBe(0);
  });

  it("handles different scales without a rounding step", () => {
    expect(decimalSum([1, 0.001])).toBe(1.001);
    expect(decimalSum([0.1, 0.02])).toBe(0.12);
    expect(decimalSum([])).toBe(0);
  });

  it("adds integers and zero exactly", () => {
    expect(decimalSum([2, 3])).toBe(5);
    expect(decimalSum([0, 0.5])).toBe(0.5);
  });

  it("reports when a value has no exact decimal form rather than pretending", () => {
    // An exponent spelling has no plain decimal expansion to align.
    expect(decimalExact([0.1, 1e21])).toBe(false);
    expect(decimalExact([0.1, 0.2])).toBe(true);
    // The fallback is ordinary float addition, disclosed by `decimalExact`.
    expect(decimalSum([1e21, 0.1])).toBe(1e21 + 0.1);
  });
});

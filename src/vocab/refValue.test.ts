import { describe, expect, it } from "vitest";
import { formatBlockRefValue, parseBlockRefValue } from "./refValue";

const UUID = "6650b2a4-0000-4000-8000-000000000004";

describe("parseBlockRefValue", () => {
  it("parses a bare ((block-id))", () => {
    expect(parseBlockRefValue(`((${UUID}))`)).toBe(UUID);
  });

  it("tolerates surrounding whitespace", () => {
    expect(parseBlockRefValue(`  ((${UUID}))  `)).toBe(UUID);
  });

  it("rejects the triple-bracket form OG treats as an invalid reference (GH #589)", () => {
    expect(parseBlockRefValue(`(((${UUID})))`)).toBeNull();
  });

  it("rejects a value that is not a bare block reference", () => {
    expect(parseBlockRefValue("[[Food]]")).toBeNull();
    expect(parseBlockRefValue("plain text")).toBeNull();
    expect(parseBlockRefValue("")).toBeNull();
    expect(parseBlockRefValue("(())")).toBeNull();
    expect(parseBlockRefValue("((two words))")).toBeNull();
  });
});

describe("formatBlockRefValue", () => {
  it("round-trips through parseBlockRefValue", () => {
    expect(formatBlockRefValue(UUID)).toBe(`((${UUID}))`);
    expect(parseBlockRefValue(formatBlockRefValue(UUID))).toBe(UUID);
  });
});

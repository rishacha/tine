import { describe, expect, it } from "vitest";
import { reduceChildValues } from "./rollup";
import { errorValue, numberValue, nullValue, textValue } from "../value";

describe("rollup sum/skip semantics over child values (phase 2.3, §9.4)", () => {
  it("sums the numeric children", () => {
    expect(reduceChildValues("sum", [numberValue(2), numberValue(3)])).toEqual(numberValue(5));
  });

  it("skips a null and a non-numeric child, and discloses how many", () => {
    // The engine's rule (statistics.rs): absent or unparseable rows SKIP and are counted.
    expect(reduceChildValues("sum", [numberValue(2), nullValue(), textValue("rest"), numberValue(3)]))
      .toEqual({ kind: "number", value: 5, disclosure: { skipped: 2 } });
  });

  it("averages by CONTRIBUTORS, so a prose child cannot drag the average down", () => {
    expect(reduceChildValues("avg", [numberValue(2), textValue("rest"), numberValue(4)]))
      .toEqual({ kind: "number", value: 3, disclosure: { skipped: 1 } });
  });

  it("has no honest number when no child contributes — never a silent zero", () => {
    const result = reduceChildValues("avg", [textValue("a"), nullValue()]);
    expect(result.kind).toBe("error");
    expect((result as { message: string }).message).toContain("2 skipped");
  });

  it("has no honest number when the block has no children at all", () => {
    expect(reduceChildValues("sum", []).kind).toBe("error");
  });

  it("propagates a child's OWN error instead of counting it as a skip", () => {
    const boom = errorValue("weight expects number");
    expect(reduceChildValues("sum", [numberValue(1), boom])).toEqual(boom);
  });

  it("refuses a non-finite total rather than showing an unbounded number", () => {
    expect(reduceChildValues("sum", [numberValue(Number.MAX_VALUE), numberValue(Number.MAX_VALUE)]).kind).toBe("error");
  });
});


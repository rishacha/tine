import { createMemo, createRoot, createSignal } from "solid-js";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cellView } from "./cellPresentation";
import { boardCardChips } from "./boardColumns";
import { initParser } from "../render/parse";
import { resetStore } from "../document";
import { type FeedPage, type Node } from "../document/model";
import { setDoc } from "../document/model";
import { adoptResults, captureResultsTicket } from "../queryResultsEpoch";
import {
  computeFormulaResults,
  createFormulaResultsMemo,
  fieldValueToFormulaValue,
  formulaResultKey,
  formulaRowKey,
  formulaValueText,
  liveFormulaRowNode,
  readFormulaRowField,
  rowsLookupSource,
} from "./formulaEval";
import {
  booleanValue,
  nullValue,
  numberValue,
  parseDateValue,
  textValue,
  type FormulaValue,
} from "./formula/value";

function dateValue(source: string): FormulaValue {
  const parsed = parseDateValue(source);
  if (!parsed) throw new Error(`Bad date fixture ${source}`);
  return parsed;
}

afterEach(() => {
  resetStore();
});

beforeAll(async () => {
  await initParser();
});

describe("formula eval context", () => {
  it("converts field values to FormulaValue using the documented table", () => {
    expect(fieldValueToFormulaValue("prop:missing", null)).toEqual(nullValue());
    expect(fieldValueToFormulaValue("prop:qty", { text: "12.5", raw: "12.5" })).toEqual(numberValue(12.5));
    expect(fieldValueToFormulaValue("deadline", { text: "2026-07-08", raw: "2026-07-08" })).toEqual(
      dateValue("2026-07-08")
    );
    expect(fieldValueToFormulaValue("prop:done", { text: "TRUE", raw: "TRUE" })).toEqual(booleanValue(true));
    expect(fieldValueToFormulaValue("tags", { text: "#alpha #beta", raw: "alpha beta" })).toEqual({
      kind: "list",
      values: [textValue("alpha"), textValue("beta")],
    });
    expect(fieldValueToFormulaValue("prop:estimate", { text: "2h", raw: "2h" })).toEqual(textValue("2h"));
    // planning facets carry OG's day-name tail — must still coerce to date
    // (orchestrator fix: they degraded to text, breaking `deadline < today()`)
    expect(fieldValueToFormulaValue("scheduled", { text: "2026-07-08 Wed", raw: "2026-07-08 Wed" })).toEqual(
      dateValue("2026-07-08")
    );
    expect(fieldValueToFormulaValue("deadline", { text: "2026-07-10 Fri .+1w", raw: "2026-07-10 Fri .+1w" })).toEqual(
      dateValue("2026-07-10")
    );
  });

  it("memoizes formula evaluation across unrelated signal reads", () => {
    createRoot((dispose) => {
      const [unrelated, setUnrelated] = createSignal(0);
      let evaluations = 0;
      const results = createFormulaResultsMemo({
        rows: () => [{ id: "r1", page: "Sheet" }],
        formulas: () => new Map([["total", "1 + 1"]]),
        now: () => new Date(2026, 0, 1),
        onEvaluate: () => {
          evaluations += 1;
        },
      });
      const view = createMemo(() => {
        unrelated();
        return formulaValueText(results().get(formulaResultKey("r1", "total")));
      });

      expect(view()).toBe("2");
      expect(evaluations).toBe(1);
      setUnrelated(1);
      expect(view()).toBe("2");
      expect(evaluations).toBe(1);
      dispose();
    });
  });

  it("keeps same-UUID page and journal rows distinct and only reads the matching live node", async () => {
    const loaded: Node = {
      id: "same-id",
      raw: "Loaded page row\nscore:: 1",
      collapsed: false,
      parent: null,
      page: "Twin",
      children: [],
    };
    const page: FeedPage = {
      name: "Twin",
      kind: "page",
      title: "Twin",
      preBlock: null,
      roots: [loaded.id],
      format: "md",
      readOnly: false,
      guide: false,
    };
    setDoc({ byId: { [loaded.id]: loaded }, pages: [page], feed: [page.name], loaded: true });
    await Promise.resolve();

    const pageRow = {
      id: loaded.id,
      page: page.name,
      kind: "page" as const,
      dto: { id: loaded.id, raw: "Page DTO\nscore:: 7", collapsed: false, children: [], properties: [["score", "7"] as [string, string]] },
    };
    const journalRow = {
      id: loaded.id,
      page: page.name,
      kind: "journal" as const,
      dto: { id: loaded.id, raw: "Journal DTO\nscore:: 9", collapsed: false, children: [], properties: [["score", "9"] as [string, string]] },
    };
    adoptResults([pageRow, journalRow], captureResultsTicket());

    expect(formulaRowKey(pageRow)).not.toBe(formulaRowKey(journalRow));
    expect(liveFormulaRowNode(pageRow)?.raw).toBe(loaded.raw);
    expect(liveFormulaRowNode(journalRow)).toBeNull();
    expect(readFormulaRowField(pageRow, "prop:score")?.text).toBe("1");
    expect(readFormulaRowField(journalRow, "prop:score")?.text).toBe("9");
  });

  it("keeps a multi-word tag one member when tags become a formula list", () => {
    const row = {
      id: "t1",
      page: "P",
      kind: "page" as const,
      dto: { id: "t1", raw: "Task\ntags:: [[big idea]], plain", collapsed: false, children: [], tags: ["big idea", "plain"], properties: [["tags", "[[big idea]], plain"] as [string, string]] },
    };
    const value = fieldValueToFormulaValue("tags", readFormulaRowField(row, "tags"));
    expect(value).toEqual({ kind: "list", values: [textValue("big idea"), textValue("plain")] });
  });

  it("shows a multi-word tag as one chip in table cells and board cards", () => {
    const row = {
      id: "t2",
      page: "P",
      kind: "page" as const,
      dto: { id: "t2", raw: "Task", collapsed: false, children: [], tags: ["big idea", "plain"], properties: [] },
    };
    expect(cellView("tags", undefined, readFormulaRowField(row, "tags"))).toEqual({ k: "chips", values: ["#big idea", "#plain"] });
    expect(boardCardChips(row, "state").tags).toEqual(["#big idea", "#plain"]);
    expect(boardCardChips(row, "tags").tags).toEqual([]);
  });
});

describe("cross-block lookups join the formula DAG (§9.6)", () => {
  const now = new Date(2026, 0, 15);
  const rec = (id: string, name: string) => ({
    id,
    page: "P",
    kind: "page" as const,
    dto: {
      id,
      raw: `Rec ${name}`,
      collapsed: false,
      children: [],
      tags: ["Rec"],
      properties: [["name", name], ["tags", "Rec"]] as [string, string][],
    },
  });

  it("reads another block's DERIVED (formula:) field through lookup", () => {
    const a = rec("a", "a");
    const b = rec("b", "b");
    const formulas = new Map<string, string>([
      ["x", 'lookup("Rec", "name", "b", "formula:y")'],
      ["y", "41 + 1"],
    ]);
    const { results } = computeFormulaResults([a], formulas, now, undefined,
      rowsLookupSource([a, b], { formulas, now }));
    expect(results.get(formulaResultKey(a, "x"))).toEqual(numberValue(42));
  });

  it("evaluates a cycle across two blocks to a visible error on both, never a hang", () => {
    const a = rec("a", "a");
    const b = rec("b", "b");
    const formulas = new Map<string, string>([
      ["x", 'lookup("Rec", "name", "b", "formula:y")'],
      ["y", 'lookup("Rec", "name", "a", "formula:x")'],
    ]);
    const { results } = computeFormulaResults([a, b], formulas, now, undefined,
      rowsLookupSource([a, b], { formulas, now }));
    for (const [row, name] of [[a, "x"], [b, "y"]] as const) {
      const value = results.get(formulaResultKey(row, name))!;
      expect(value.kind).toBe("error");
      expect((value as { message: string }).message).toContain("Formula cycle");
    }
  });

  it("still reports an in-block cycle with the bare formula names", () => {
    // The cross-block chain qualifies entries by block; a single block's own cycle must
    // still read as bare names with no `blockId::` noise. The rotation depends on which
    // member is entered first (the root formula is not itself on the chain).
    const a = rec("a", "a");
    const formulas = new Map<string, string>([["x", "formula.y + 1"], ["y", "formula.x + 1"]]);
    const { results } = computeFormulaResults([a], formulas, now, undefined, rowsLookupSource([a]));
    const message = (results.get(formulaResultKey(a, "x")) as { message: string }).message;
    expect(message).toBe("Formula cycle: y -> x -> y");
    expect(message).not.toContain("::");
  });
});

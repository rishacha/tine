import { describe, expect, it } from "vitest";
import {
  MAX_PICKER_RESULTS,
  contextLabel,
  costLabel,
  currentChoice,
  findModel,
  pricePerMillion,
  searchModels,
  tokenLabel,
  type ModelChoice,
} from "./models";

const MODELS: ModelChoice[] = [
  { id: "openrouter/auto", name: "Auto Router", vision: true, tools: true },
  { id: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet 4.5", vision: true, tools: true },
  { id: "meta/llama-3.3-70b", name: "Llama 3.3 70B", vision: false, tools: false },
];

describe("the model picker's lookups", () => {
  it("searches ids and names, in catalogue order", () => {
    expect(searchModels(MODELS, "").map((model) => model.id)).toEqual(MODELS.map((m) => m.id));
    expect(searchModels(MODELS, "claude").map((model) => model.id)).toEqual([
      "anthropic/claude-sonnet-4.5",
    ]);
    expect(searchModels(MODELS, "LLAMA").map((model) => model.id)).toEqual(["meta/llama-3.3-70b"]);
    expect(searchModels(MODELS, "nothing")).toEqual([]);
  });

  it("caps what it lists, because nobody scrolls to the end of a catalogue", () => {
    const many = Array.from({ length: MAX_PICKER_RESULTS + 20 }, (_, index) => ({
      id: `vendor/model-${index}`,
      name: `Model ${index}`,
      vision: false,
      tools: false,
    }));
    expect(searchModels(many, "").length).toBe(MAX_PICKER_RESULTS);
  });

  it("finds a model, and keeps the current one selectable without a catalogue", () => {
    expect(findModel(MODELS, "openrouter/auto")?.name).toBe("Auto Router");
    expect(findModel(MODELS, "gone/model")).toBeUndefined();
    // The list failed to load, or the model is not in it: the current id is still
    // offered, so the picker always has something to show and click.
    expect(currentChoice("gone/model")).toEqual([
      { id: "gone/model", name: "gone/model", vision: false, tools: false },
    ]);
    expect(currentChoice("openrouter/auto", MODELS)[0].name).toBe("Auto Router");
  });
});

describe("the figures the picker and the meter show", () => {
  it("prices per million tokens, the unit models are compared in", () => {
    expect(pricePerMillion(0.000003)).toBe("3.00");
    expect(pricePerMillion(0.00000015)).toBe("0.15");
    expect(pricePerMillion(0.00002)).toBe("20");
    expect(pricePerMillion(0)).toBe("0");
    // Absent is absent: no price was reported, so none is shown.
    expect(pricePerMillion(undefined)).toBeNull();
  });

  it("names a context window and a token count briefly", () => {
    expect(contextLabel(200_000)).toBe("200k");
    expect(contextLabel(1_000_000)).toBe("1M");
    expect(contextLabel(8192)).toBe("8k");
    expect(contextLabel(undefined)).toBeNull();
    expect(contextLabel(null)).toBeNull();
    expect(tokenLabel(512)).toBe("512");
    expect(tokenLabel(1234)).toBe("1.2k");
    expect(tokenLabel(34_500)).toBe("35k");
    expect(tokenLabel(1_200_000)).toBe("1.2M");
  });

  it("shows a cost that would round to nothing", () => {
    // A task costs fractions of a cent: rounding to cents would show every run free.
    expect(costLabel(0)).toBe("$0");
    expect(costLabel(0.0034)).toBe("$0.0034");
    expect(costLabel(1.2)).toBe("$1.20");
  });
});

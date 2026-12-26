// A source chip (§6.3) that IS a tag is drawn in that TAG's colour (ADR 0087) — the same
// `color::` on the tag's page the inline `#tag`, the tag page and the calendar's item chips
// read — while a task or property source keeps the neutral chip: there is no tag to colour it
// by, and inventing one would be a second colour source (ADR 0086/0087).
import { afterEach, beforeAll, expect, it } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { resetStore } from "../document";
import { setDoc } from "../document/model";
import { rawText } from "../i18n";
import { BLOCK_COLOR_SWATCH } from "../blockColors";
import { CalendarSourceChip } from "./SourceChip";
import { TAG_SOURCE_PREFIX, type CalendarSource } from "./collector";

beforeAll(() => initParser());
afterEach(() => {
  resetStore();
  document.body.innerHTML = "";
});

/** The only place a tag colour comes from: the tag's own page. */
function graphWithTagColour() {
  setDoc({
    byId: { wcolor: { id: "wcolor", raw: "color:: red", page: "Workout", parent: null, children: [], collapsed: false } },
    pages: [{ name: "Workout", kind: "page", title: "Workout", preBlock: null, roots: ["wcolor"], format: "md", readOnly: false, guide: false }],
    feed: ["Workout"],
    loaded: true,
  });
}

const tagSource: CalendarSource = { id: `${TAG_SOURCE_PREFIX}Workout`, label: rawText("#Workout"), query: '(tag "Workout")' };

function mount(source: CalendarSource, hidden = false) {
  const root = document.createElement("div");
  document.body.append(root);
  const toggles: string[] = [];
  const dispose = render(() => <CalendarSourceChip source={source} hidden={hidden} onToggle={() => toggles.push(source.id)} />, root);
  return { dispose, toggles, chip: () => root.querySelector(".calendar-source") as HTMLElement };
}

it("gives a tag chip the calendar's plain surface, with the tag as the text colour", () => {
  graphWithTagColour();
  const { chip, dispose } = mount(tagSource);
  expect(chip().textContent).toBe("#Workout");
  // The colour IS the chip's text colour (the same `--tine-tag-color` every tag surface reads),
  // and the chip keeps the sort of surface the calendar itself has — never a wash of the colour,
  // so the tag reads as a tag rather than as a green (or red) smudge beside its neighbours.
  expect(chip().classList.contains("calendar-source-tag")).toBe(true);
  expect(chip().style.getPropertyValue("--tine-tag-color")).toBe(BLOCK_COLOR_SWATCH.red);
  expect(chip().style.getPropertyValue("background")).toBe("");
  expect(chip().style.getPropertyValue("color")).toBe("");
  dispose();
});

it("leaves a source that is not a tag uncoloured, and unsaid", () => {
  graphWithTagColour();
  const { chip, dispose } = mount({ id: "tasks", label: rawText("Tasks"), query: "(task)" });
  expect(chip().classList.contains("calendar-source-tag")).toBe(false);
  expect(chip().style.getPropertyValue("--tine-tag-color")).toBe("");
  dispose();
});

it("keeps the tag colour on a switched-off source, which still reads muted", () => {
  graphWithTagColour();
  const { chip, dispose, toggles } = mount(tagSource, true);
  expect(chip().classList.contains("calendar-source-off")).toBe(true);
  expect(chip().getAttribute("aria-pressed")).toBe("false");
  expect(chip().style.getPropertyValue("--tine-tag-color")).toBe(BLOCK_COLOR_SWATCH.red);
  chip().click();
  expect(toggles).toEqual([tagSource.id]);
  dispose();
});

it("carries no colour when the tag's page declares none (honest degradation, ADR 0086)", () => {
  const { chip, dispose } = mount(tagSource);
  // Still a TAG source — the chip is the tag's — it simply has no colour to show.
  expect(chip().classList.contains("calendar-source-tag")).toBe(true);
  expect(chip().style.getPropertyValue("--tine-tag-color")).toBe("");
  dispose();
});

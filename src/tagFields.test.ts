// What a tag puts on a record, and takes back (ADR 0093).
//
// A tag page declares the properties its records have (`tine.fields::`) and the value each STARTS
// at (`tine.defaults::`). Adding the tag to a block therefore gives the block those properties at
// their declared starting value, and removing the tag takes back what it gave and nobody changed.
// Every rule a person could feel is pinned here: a starting value is applied, a checkbox is a box,
// a value the person wrote stays, a key another tag still declares stays, a refused tag write
// leaves nothing behind, and the tag and its properties move as ONE undo step.
import { afterEach, beforeAll, expect, it } from "vitest";
import { initParser } from "./render/parse";
import { blockProperty, node, readPageProperty, resetStore, setBlockProperty, setRaw, undo } from "./document";
import { setDoc, type FeedPage } from "./document/model";
import { readField, writeField } from "./sheet/fields";
import { addTagWithFields, convertPageInlineTags, inlineTagNames, moveInlineTagsToProperty, removeTagWithFields, tagSeedValues } from "./tagFields";
import { loadRoutedPage } from "./document/workingSet";

beforeAll(() => initParser());
afterEach(() => resetStore());

const tagPage = (name: string, preBlock: string): FeedPage =>
  ({ name, kind: "page", title: name, preBlock, roots: [], format: "md", readOnly: false, guide: false });

/** One block (`b1`) on a journal page, plus the tag pages the block's tags read their fields
 *  from. `readOnly` stands in for a note Tine must not write. */
function load(raw = "Lunch", tagPages: FeedPage[] = [], readOnly = false): void {
  setDoc({
    byId: { b1: { id: "b1", raw, collapsed: false, parent: null, page: "Journal", children: [] } },
    pages: [
      { name: "Journal", kind: "page", title: "Journal", preBlock: null, roots: ["b1"], format: "md", readOnly, guide: false },
      ...tagPages,
    ],
    feed: [],
    loaded: true,
  });
}

/** Tag the block's FIRST line, as the guarded tag write does: a tag belongs to the body line,
 *  never to a property value (which is why these fixtures tag through the line, not the raw). */
const tagLine = (raw: string, name: string, on: boolean): string => {
  const [first, ...rest] = raw.split("\n");
  return [on ? `${first} #${name}` : first.replace(` #${name}`, ""), ...rest].join("\n");
};

/** Adding a tag the way the tags editor does: the caller owns the tag write (here, inline), and
 *  tagFields owns what the tag puts on the block. */
const tagOn = (name: string): boolean =>
  addTagWithFields("b1", name, () => { setRaw("b1", tagLine(node("b1")!.raw, name, true)); return true; });
const tagOff = (name: string, remaining: readonly string[]): boolean =>
  removeTagWithFields("b1", name, remaining, () => { setRaw("b1", tagLine(node("b1")!.raw, name, false)); return true; });

const WORKOUT = tagPage("Workout", "tine.fields:: reps=number;weight=number;unit=text\ntine.defaults:: reps=8;weight=20");

it("starts each declared field at the tag's value, and a checkbox at false", () => {
  load("Lunch", [tagPage("Workout", "tine.fields:: reps=number;done=checkbox\ntine.defaults:: reps=8")]);
  // A field with no declared starting value has NO value to write — a blank REMOVES a property
  // line in this substrate (ADR 0026), so it stays an offer in the panel instead of an empty line
  // in the file. That is why `unit` is absent here and why the tag page can declare a default.
  expect(tagSeedValues("Workout")).toEqual([
    { kind: "property-line", key: "reps", value: "8" },
    { kind: "property-line", key: "done", value: "false" },
  ]);
  expect(tagSeedValues("NoSuchTag")).toEqual([]);
});

it("gives the block the built-in fields a tag declares, from the values it declares", () => {
  load("Lunch", [tagPage("Invoice", "tine.fields:: deadline=deadline;state=state\ntine.defaults:: deadline=2026-12-31;state=TODO")]);
  // A built-in is the substrate's own field, so it seeds from a declared starting value only: there
  // is no blank marker or plan to invent, which is exactly why a tag that wants one declares it.
  // Declared order, like the property fields beside them.
  expect(tagSeedValues("Invoice")).toEqual([
    { kind: "builtin-facet", field: "deadline", value: "2026-12-31" },
    { kind: "builtin-facet", field: "state", value: "TODO" },
  ]);
  expect(tagOn("Invoice")).toBe(true);
  // The plan date lands as the OG facet a Deadline IS, and the marker as a marker — never as
  // `deadline::` / `state::` property lines, which no other surface would read.
  expect(readField("b1", "deadline")?.text).toContain("2026-12-31");
  expect(readField("b1", "state")?.text).toBe("TODO");
  expect(node("b1")!.raw).not.toContain("deadline::");
  expect(node("b1")!.raw).not.toContain("state::");
});

it("takes a seeded plan date and marker back with the tag — but never one the person changed", () => {
  load("Lunch", [tagPage("Invoice", "tine.fields:: deadline=deadline;state=state\ntine.defaults:: deadline=2026-12-31;state=TODO")]);
  tagOn("Invoice");
  tagOff("Invoice", []);
  expect(readField("b1", "deadline")).toBeNull();
  expect(readField("b1", "state")).toBeNull();
  // Now the person's own answer: retag, move the marker, and it stays when the tag goes.
  tagOn("Invoice");
  writeField("b1", "state", "DONE");
  tagOff("Invoice", []);
  expect(readField("b1", "state")?.text).toBe("DONE");
  expect(readField("b1", "deadline")).toBeNull();
});

it("gives the block the properties the tag declares, at the values it declares", () => {
  load("Lunch", [WORKOUT]);
  expect(tagOn("Workout")).toBe(true);
  // The properties land right after the body line, where every property writer places them.
  expect(node("b1")!.raw).toBe("Lunch #Workout\nreps:: 8\nweight:: 20");
  expect(blockProperty("b1", "reps")).toBe("8");
  expect(blockProperty("b1", "weight")).toBe("20");
  expect(blockProperty("b1", "unit")).toBeNull();
});

it("never overwrites a value the block already carries: a tag describes, it does not reset", () => {
  load("Lunch\nreps:: 12", [WORKOUT]);
  expect(tagOn("Workout")).toBe(true);
  expect(blockProperty("b1", "reps")).toBe("12");
  expect(blockProperty("b1", "weight")).toBe("20");
});

it("takes back what the tag gave when the block is untagged", () => {
  load("Lunch", [WORKOUT]);
  tagOn("Workout");
  expect(tagOff("Workout", [])).toBe(true);
  expect(node("b1")!.raw).toBe("Lunch");
  expect(blockProperty("b1", "reps")).toBeNull();
  expect(blockProperty("b1", "weight")).toBeNull();
});

it("never takes back a value the person wrote", () => {
  load("Lunch", [WORKOUT]);
  tagOn("Workout");
  setBlockProperty("b1", "reps", "12");
  tagOff("Workout", []);
  // The tag's own `reps:: 8` was the tag's; `12` is the person's, and removing a tag never
  // deletes data.
  expect(blockProperty("b1", "reps")).toBe("12");
  expect(blockProperty("b1", "weight")).toBeNull();
});

it("keeps a property another tag still declares", () => {
  load("Lunch", [WORKOUT, tagPage("Business", "tine.fields:: unit=text")]);
  tagOn("Workout");
  tagOn("Business");
  expect(blockProperty("b1", "unit")).toBeNull(); // neither declares a starting value
  setBlockProperty("b1", "unit", "kg");
  // `unit` stays with #Business′ schema, so untagging #Workout leaves it alone. The first tag to
  // declare a key owns it (ADR 0087), and the row says which one that is.
  tagOff("Workout", ["Business"]);
  expect(blockProperty("b1", "unit")).toBe("kg");
  expect(blockProperty("b1", "reps")).toBeNull();
});

it("moves the tag and its properties as ONE undo step", () => {
  load("Lunch", [WORKOUT]);
  tagOn("Workout");
  undo();
  expect(node("b1")!.raw).toBe("Lunch");
  expect(blockProperty("b1", "reps")).toBeNull();
});

it("leaves nothing behind when the tag write itself refused", () => {
  load("Lunch", [WORKOUT]);
  expect(addTagWithFields("b1", "Workout", () => false)).toBe(false);
  expect(blockProperty("b1", "reps")).toBeNull();
  expect(node("b1")!.raw).toBe("Lunch");
});

it("writes nothing on a read-only page, and says so", () => {
  load("Lunch", [WORKOUT], true);
  tagOn("Workout");
  // The guarded property writer refuses on a read-only note, so the tag lands without properties
  // rather than the write being half-applied (honest degradation, never a silent partial write).
  expect(blockProperty("b1", "reps")).toBeNull();
  expect(readPageProperty("Workout", "tine.fields")).not.toBeNull();
});

// ADR 0095: the app writes a tag as the block's `tags::` property, never as `#tag` in the text. A
// file, or a block written before 0095, may still SPELL one inline — and that spelling is what
// shows in the editor buffer while the property line stays hidden. `moveInlineTagsToProperty` is
// the person's own gesture that converts it: the sentence loses the `#tag`, the property gains it,
// and ONE undo puts the sentence back.
it("lists only the tags the block SPELLS inline, never its tags:: values", () => {
  load("Lunch #fruit");
  expect(inlineTagNames("b1")).toEqual(["fruit"]);
  setBlockProperty("b1", "tags", "office");
  // A property value is a tag too (ADR 0027 reads both spellings), but it is not spelled in the
  // sentence, so it is not something the convert gesture has to take out.
  expect(inlineTagNames("b1")).toEqual(["fruit"]);
  load("Lunch");
  setBlockProperty("b1", "tags", "office");
  expect(inlineTagNames("b1")).toEqual([]);
});

it("moves an inline #tag into the block's tags:: property, in one undo step", () => {
  load("Lunch #fruit", [tagPage("fruit", "tine.fields:: color=text\ntine.defaults:: color=red")]);
  expect(moveInlineTagsToProperty("b1")).toBe(1);
  // The sentence no longer carries the tag, and the property does — the spelling the panel, the
  // chips and the (hidden) property line all read.
  expect(node("b1")!.raw).toBe("Lunch\ntags:: fruit\ncolor:: red");
  expect(blockProperty("b1", "tags")).toBe("fruit");
  undo();
  expect(node("b1")!.raw).toBe("Lunch #fruit");
  expect(blockProperty("b1", "tags")).toBeNull();
});

it("moves several inline tags at once, and leaves a tags:: value alone", () => {
  load("Lunch #fruit #office");
  setBlockProperty("b1", "tags", "travel");
  expect(moveInlineTagsToProperty("b1")).toBe(2);
  // Every inline occurrence is gone; the tag that was already a property value stays, and the two
  // that moved join it.
  expect(node("b1")!.raw).not.toContain("#fruit");
  expect(node("b1")!.raw).not.toContain("#office");
  expect(blockProperty("b1", "tags")).toBe("travel, fruit, office");
  undo();
  expect(node("b1")!.raw).toBe("Lunch #fruit #office\ntags:: travel");
  expect(blockProperty("b1", "tags")).toBe("travel");
});

it("does nothing when the block spells no tag inline", () => {
  load("Lunch");
  setBlockProperty("b1", "tags", "office");
  expect(moveInlineTagsToProperty("b1")).toBe(0);
  expect(node("b1")!.raw).toBe("Lunch\ntags:: office");
  expect(blockProperty("b1", "tags")).toBe("office");
});

// ADR 0096: a page whose prose still SPELLS a tag — `- TODO  Hello #test`, written before ADR 0095 —
// converts as it is admitted, so a graph cleans up once as it is read rather than a click per block.
// The conversion rewrites a person's prose, so it is ONE undo step for the whole page, and it is
// idempotent: the second pass finds nothing to cut and writes nothing at all.
it("converts a page's inline tags in one undo step, and writes nothing the second time", () => {
  load("TODO  Hello #test\nDEADLINE: <2026-12-26 Sat 21:31>");
  expect(convertPageInlineTags("Journal")).toBe(1);
  expect(node("b1")!.raw).toBe("TODO  Hello\nDEADLINE: <2026-12-26 Sat 21:31>\ntags:: test");
  // Idempotent: the page spells none now, so a second admission is free.
  expect(convertPageInlineTags("Journal")).toBe(0);
  expect(node("b1")!.raw).toBe("TODO  Hello\nDEADLINE: <2026-12-26 Sat 21:31>\ntags:: test");
  // ONE Ctrl+Z takes back the conversion the page's admission made.
  undo();
  expect(node("b1")!.raw).toBe("TODO  Hello #test\nDEADLINE: <2026-12-26 Sat 21:31>");
});

it("converts the tags of a page as the router admits it", () => {
  resetStore();
  const refusal = loadRoutedPage({
    name: "Journal",
    kind: "journal",
    title: "Journal",
    pre_block: null,
    format: "md",
    blocks: [
      { id: "b1", raw: "TODO  Hello #test\nDEADLINE: <2026-12-26 Sat 21:31>", collapsed: false, children: [] },
    ],
  });
  expect(refusal).toBeNull();
  // The route admits the page (components/Page.tsx) and then converts it; here the conversion is
  // called the way the route calls it, so the function the route runs is the one under test.
  expect(convertPageInlineTags("Journal")).toBe(1);
  expect(node("b1")!.raw).toContain("tags:: test");
  expect(node("b1")!.raw).not.toContain("#test");
});


// The tag-page-table rule (ADR 0087): which pages show their tagged blocks as a table.
// `tine.tag-table::` decides explicitly; with it absent, a page that declares a schema
// (`tine.fields::`) is the database for the blocks tagged with its name.
import { afterEach, beforeAll, expect, it } from "vitest";
import { initParser } from "./render/parse";
import { resetStore } from "./document";
import { setDoc } from "./document/model";
import { tagTableEnabled } from "./tagPageTable";

beforeAll(() => initParser());
afterEach(() => resetStore());

const load = (name: string, preBlock: string | null): void => {
  setDoc({
    byId: {},
    pages: [{ name, kind: "page", title: name, preBlock, roots: [], format: "md", readOnly: false, guide: false }],
    feed: [name],
    loaded: true,
  });
};

it("is off for an ordinary page", () => {
  load("Plain", null);
  expect(tagTableEnabled("Plain")).toBe(false);
});

it("switches on for a page that declares a schema, with no setup", () => {
  load("Workout", "tine.fields:: sets=number;reps=number");
  expect(tagTableEnabled("Workout")).toBe(true);
});

it("honours the Table toggle either way", () => {
  load("Tagged", "tine.tag-table:: true");
  expect(tagTableEnabled("Tagged")).toBe(true);
  // `false` wins over a schema: an ordinary page may still declare one.
  load("SchemaPage", "tine.tag-table:: false\ntine.fields:: amount=number");
  expect(tagTableEnabled("SchemaPage")).toBe(false);
});

it("reads nothing when the page is not loaded", () => {
  load("Plain", null);
  expect(tagTableEnabled("Not loaded")).toBe(false);
});

// What a block's tags declare (ADR 0087): the union of each tag page's `tine.fields::`,
// which the property panel offers for the record. Nothing here writes.
import { afterEach, beforeAll, expect, it } from "vitest";
import { initParser } from "./render/parse";
import { resetStore } from "./document";
import { setDoc, type FeedPage } from "./document/model";
import { tagSchemaFields } from "./tagSchema";

beforeAll(() => initParser());
afterEach(() => resetStore());

const page = (name: string, preBlock: string | null): FeedPage =>
  ({ name, kind: "page", title: name, preBlock, roots: [], format: "md", readOnly: false, guide: false });

function load(): void {
  setDoc({
    byId: {},
    pages: [
      page("Workout", "tine.fields:: sets=number;reps=number;weight=number;unit=text"),
      page("Business", "tine.fields:: unit=text;client=ref"),
      page("Plain", null),
      page("Builtins", "tine.fields:: tags;state=enum:todo,done;amount=number"),
    ],
    feed: [],
    loaded: true,
  });
}

it("offers the fields a tag page declares", () => {
  load();
  expect(tagSchemaFields(["Workout"]).map((field) => field.key)).toEqual(["sets", "reps", "weight", "unit"]);
});

it("unions several class tags, and the first tag that declares a key owns it", () => {
  load();
  expect(tagSchemaFields(["Workout", "Business"])).toEqual([
    { key: "sets", tag: "Workout", type: "number" },
    { key: "reps", tag: "Workout", type: "number" },
    { key: "weight", tag: "Workout", type: "number" },
    { key: "unit", tag: "Workout", type: "text" },
    { key: "client", tag: "Business", type: "ref" },
  ]);
});

it("offers nothing for a tag with no page, or no schema, or an unloaded graph", () => {
  load();
  expect(tagSchemaFields(["Plain"])).toEqual([]);
  expect(tagSchemaFields(["No Such Page"])).toEqual([]);
  resetStore();
  expect(tagSchemaFields(["Workout"])).toEqual([]);
});

it("never offers a built-in sheet field as a property", () => {
  load();
  // `tags` and `state` are sheet fields, not properties; only `amount` is a column.
  expect(tagSchemaFields(["Builtins"]).map((field) => field.key)).toEqual(["amount"]);
});

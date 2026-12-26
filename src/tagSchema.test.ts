// What a block's tags declare (ADR 0087): the union of each tag page's `tine.fields::`,
// which the property panel offers for the record. Nothing here writes.
import { afterEach, beforeAll, expect, it } from "vitest";
import { initParser } from "./render/parse";
import { resetStore } from "./document";
import { setDoc, type FeedPage } from "./document/model";
import { tagSchemaFields, tagSchemaBuiltins, tagDefaultKey, parseTagDefaults } from "./tagSchema";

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
      page("Seedable", "tine.fields:: reps=number;unit=text\ntine.defaults:: reps=8;weight=20"),
      page("Invoice", "tine.fields:: deadline=deadline;amount=number\ntine.defaults:: deadline=2026-12-31"),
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
    { key: "sets", tag: "Workout", type: "number", defaultValue: null },
    { key: "reps", tag: "Workout", type: "number", defaultValue: null },
    { key: "weight", tag: "Workout", type: "number", defaultValue: null },
    { key: "unit", tag: "Workout", type: "text", defaultValue: null },
    { key: "client", tag: "Business", type: "ref", defaultValue: null },
  ]);
});

it("offers nothing for a tag with no page, or no schema, or an unloaded graph", () => {
  load();
  expect(tagSchemaFields(["Plain"])).toEqual([]);
  expect(tagSchemaFields(["No Such Page"])).toEqual([]);
  resetStore();
  expect(tagSchemaFields(["Workout"])).toEqual([]);
});

it("reads each field's starting value from the tag page's `tine.defaults::`", () => {
  load();
  // A tag may declare a starting value for every field, for some, or for none; a value for a key
  // the tag does NOT declare is dropped — it could never be applied to a record.
  expect(tagSchemaFields(["Seedable"])).toEqual([
    { key: "reps", tag: "Seedable", type: "number", defaultValue: "8" },
    { key: "unit", tag: "Seedable", type: "text", defaultValue: null },
  ]);
});

it("parses the defaults line as the same `key=value` family as the schema", () => {
  expect(parseTagDefaults("reps=8;unit=kg")).toEqual(new Map([["reps", "8"], ["unit", "kg"]]));
  // A malformed or empty entry declares nothing; a key is normalized so a default is found however
  // the file spells it.
  expect(parseTagDefaults("junk;blank=;Reps=8")).toEqual(new Map([["reps", "8"]]));
});

it("reads the built-in fields a tag declares, with their starting values", () => {
  load();
  // A builtin column is declared by repeating its name (`deadline=deadline`); `state=enum:todo,done`
  // is NOT a builtin declaration — the substrate owns that field's type — so Builtins declares none.
  expect(tagSchemaBuiltins(["Builtins"])).toEqual([]);
  expect(tagSchemaBuiltins(["Invoice"])).toEqual([{ field: "deadline", tag: "Invoice", defaultValue: "2026-12-31" }]);
  expect(tagSchemaBuiltins(["No Such Page"])).toEqual([]);
});

it("keys a starting value the way its field is written, and refuses the fields that take none", () => {
  expect(tagDefaultKey("prop:Amount")).toBe("amount");
  expect(tagDefaultKey("deadline")).toBe("deadline");
  // A record's page is where it lives, and a block's tags are edited on the block itself.
  expect(tagDefaultKey("page")).toBeNull();
  expect(tagDefaultKey("tags")).toBeNull();
});

it("never offers a built-in sheet field as a property", () => {
  load();
  // `tags` and `state` are sheet fields, not properties; only `amount` is a column.
  expect(tagSchemaFields(["Builtins"]).map((field) => field.key)).toEqual(["amount"]);
});

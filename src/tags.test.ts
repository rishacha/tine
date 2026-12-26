import { describe, expect, it } from "vitest";
import { tagNamesInPropertyValue, quotedTagPropertyValue, tagRef } from "./tags";

describe("a `tags` property value names its tags (OG's autolinked list)", () => {
  it("reads bare, bracketed and hash-prefixed entries, comma or space separated", () => {
    expect(tagNamesInPropertyValue("Workout, [[Trip Planning]], #Health")).toEqual(["Workout", "Trip Planning", "Health"]);
    expect(tagNamesInPropertyValue("[[A]] [[B]]")).toEqual(["A", "B"]);
    expect(tagNamesInPropertyValue("#A,#B")).toEqual(["A", "B"]);
    expect(tagNamesInPropertyValue("  one  ")).toEqual(["one"]);
    expect(tagNamesInPropertyValue("")).toEqual([]);
    expect(tagNamesInPropertyValue(",, ")).toEqual([]);
  });

  it("keeps an unterminated bracket's text rather than dropping the value", () => {
    expect(tagNamesInPropertyValue("[[Open")).toEqual(["Open"]);
  });

  it("treats an entirely quoted value as literal, so it names no tag", () => {
    expect(quotedTagPropertyValue("\"not a tag\"")).toBe(true);
    expect(quotedTagPropertyValue(" \"a\", b ")).toBe(false);
    expect(quotedTagPropertyValue("plain")).toBe(false);
  });
});

describe("tagRef", () => {
  it("keeps parser-safe names bare, including non-ASCII", () => {
    expect(tagRef("sheets")).toBe("#sheets");
    expect(tagRef("a/b_c.d-e")).toBe("#a/b_c.d-e");
    expect(tagRef("čeština")).toBe("#čeština"); // unicode letters are valid bare tags
    expect(tagRef("výuka2026")).toBe("#výuka2026");
  });

  it("brackets names the tag lexer would truncate or misparse", () => {
    expect(tagRef("multi word")).toBe("#[[multi word]]");
    expect(tagRef("a,b")).toBe("#[[a,b]]"); // hard stop
    expect(tagRef("c#")).toBe("#[[c#]]"); // hard stop
    expect(tagRef("why?")).toBe("#[[why?]]");
    expect(tagRef("re:search")).toBe("#[[re:search]]");
    expect(tagRef("quo'te")).toBe("#[[quo'te]]");
    expect(tagRef("br[ack]et")).toBe("#[[br[ack]et]]");
    expect(tagRef("trail.")).toBe("#[[trail.]]"); // trailing delimiter run is stripped bare
    expect(tagRef("trail;")).toBe("#[[trail;]]");
    expect(tagRef("")).toBe("#[[]]");
  });
});

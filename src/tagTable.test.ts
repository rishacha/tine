// `(tag X)` is OG's `:block/path-refs` closure — a block's own references, its ancestors', AND the
// page it lives on (`tine-core/src/query/path_refs.rs`) — so the page named X matches every block ON
// X, and without a rule the tag page row-lists ITSELF in its own table (its page-name block, any
// prose written there). ADR 0087's membership rule is that a block is in a tag's table because it
// CARRIES the tag, never because of where it lives. These pin exactly that.
import { describe, expect, it } from "vitest";
import { withoutTheTagPageItself } from "./tagTable";
import type { BlockDto, RefGroup } from "./types";

function block(raw: string, tags: string[] = []): BlockDto {
  return { id: raw, raw, collapsed: false, children: [], tags };
}
function group(page: string, ...blocks: BlockDto[]): RefGroup {
  return { page, kind: "page", blocks };
}

describe("a tag page never row-lists itself (ADR 0087)", () => {
  it("drops the tag page's own blocks when they only live there", () => {
    const groups = [group("Workout", block("Workout"), block("Session\nsets:: 4"))];
    expect(withoutTheTagPageItself(groups, "Workout")).toEqual([]);
  });

  it("keeps a block on the tag page that really carries the tag, and drops its siblings", () => {
    const groups = [group("Workout", block("Workout"), block("Extra set #Workout", ["Workout"]))];
    const kept = withoutTheTagPageItself(groups, "Workout");
    expect(kept.flatMap((g) => g.blocks).map((b) => b.id)).toEqual(["Extra set #Workout"]);
  });

  it("folds the page name, so a differently-cased group is still the tag page", () => {
    expect(withoutTheTagPageItself([group("workout", block("Workout"))], "Workout")).toEqual([]);
  });

  it("leaves every other page's rows exactly as the engine answered them", () => {
    const groups = [
      group("Today", block("Bench press #Workout", ["Workout"]), block("child prose")),
      group("Workout", block("Workout")),
    ];
    const kept = withoutTheTagPageItself(groups, "Workout");
    expect(kept.map((g) => g.page)).toEqual(["Today"]);
    // The closure's inherited matches elsewhere stand: a child of a tagged block is a row.
    expect(kept[0].blocks).toHaveLength(2);
  });

  it("keeps a group whose page merely CONTAINS the tag page's name", () => {
    const groups = [group("Workout log", block("today at the gym #Workout", ["Workout"]))];
    expect(withoutTheTagPageItself(groups, "Workout").map((g) => g.page)).toEqual(["Workout log"]);
  });
});

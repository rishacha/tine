/** The tag table and its availability toggle share one keyed query lifecycle. */
import { createEffect, createResource, type Accessor } from "solid-js";
import { backend } from "./backend";
import { graphOwner, latestOwner, readOwned } from "./owned";
import { referenceKey, referenceRevision } from "./referenceKeys";
import type { BlockDto, RefGroup } from "./types";
import { readOr } from "./resourceRead";

/** `(tag X)` is OG's `:block/path-refs` closure, not "carries the tag": the block's own references,
 *  its ancestors', AND **the page it lives on** (`tine-core/src/query/path_refs.rs`). So the query
 *  also returns every block that merely LIVES on the tag page — its page-name block, any prose
 *  written there — and without this rule the tag page lists ITSELF as a row of its own table.
 *  ADR 0087's membership rule is that a block is in a tag's table because it carries the tag, so on
 *  the tag page's own rows only the blocks that really carry `#X` stay (a record someone did write
 *  there is never hidden); elsewhere the closure's inherited matches stand exactly as before.
 *  Applied before the count, so the table and its marker strip agree. O(blocks). */
export function withoutTheTagPageItself(groups: readonly RefGroup[], pageName: string): RefGroup[] {
  const key = pageName.trim().toLowerCase();
  const own = (block: BlockDto) => (block.tags ?? []).some((tag) => tag.trim().toLowerCase() === key);
  return groups
    .map((group) =>
      group.page.trim().toLowerCase() === key ? { ...group, blocks: group.blocks.filter(own) } : group)
    .filter((group) => group.blocks.length > 0);
}

export function createTagTableResource(name: Accessor<string>, enabled: Accessor<boolean> = () => true) {
  const owners = {};
  const dependency = referenceRevision(() => referenceKey("tagTable", name()));
  const resource = createResource(
    () => enabled() ? `${name()}\0${dependency.revision()}` : null,
    async (): Promise<{ groups: RefGroup[]; error?: string } | undefined> => {
      const pageName = name();
      const owner = latestOwner(owners, "tag-table", graphOwner());
      const quoted = `"${pageName.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
      try {
        const reading = await readOwned(owner, backend().parseQuery(`(tag ${quoted})`, "macro_query"));
        if (reading.kind === "stale") return undefined;
        const result = await readOwned(owner, backend().queryRun(reading.value.query, reading.value.view));
        if (result.kind === "stale") return undefined;
        const answer = result.value;
        const diagnostic = (answer.diagnostics ?? []).find(item => !item.disabled);
        const groups = diagnostic || answer.anchor !== "block" ? [] : withoutTheTagPageItself(answer.groups, pageName);
        return diagnostic ? { groups, error: diagnostic.message } : { groups };
      } catch (error) {
        return { groups: [], error: error instanceof Error ? error.message : String(error) };
      }
    },
  );
  createEffect(() => {
    const answer = readOr(resource[0], undefined, "tag table");
    if (answer) dependency.remember(answer.groups);
  });
  return resource;
}

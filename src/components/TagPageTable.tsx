import { Show, type JSX } from "solid-js";
import { t } from "../i18n";
import { createTagTableResource } from "../tagTable";
import { tagRef } from "../tags";
import { readOr } from "../resourceRead";
import { ResourceFailure } from "./ResourceFailure";
import { SheetTable } from "./SheetTable";
import { TagPageColumns } from "./TagPageColumns";
import { appendToTodayJournal, node as docNode, pageByName } from "../document";
import { startEditing } from "../editorController";
import { appNow, journalTitle } from "../journal";

/** A tag page's table (ADR 0087): the blocks carrying the tag, as a database. It lives in its
 *  own module because Page.tsx is at its 1500-line size ratchet (scripts/lib/og-enforcement.mjs)
 *  — Page re-exports this name, so every existing caller keeps working.
 *
 *  Above the table sits {@link TagPageColumns}, the page's visible column editor: what the page
 *  IS (its markers) and what its columns ARE (their fixed types). Reading is a query resource;
 *  a rejected read renders the failure row rather than an empty table that would claim "no
 *  tagged blocks". */
export function TagPageTable(props: { pageName: string }): JSX.Element {
  const [groupsResource, { refetch }] = createTagTableResource(() => props.pageName);
  // A rejected read (the query lifecycle reports its own failures as `error`, so this
  // is the unanticipated case) must not throw into render: readOr, and the
  // failure row because an empty table would claim "no tagged blocks".
  const answer = () => readOr(groupsResource, undefined, "tag table");
  const rowCount = () => (answer()?.groups ?? []).reduce((count, group) => count + group.blocks.length, 0);
  const addRow = async () => {
    const ok = await appendToTodayJournal(`${tagRef(props.pageName)} `);
    if (!ok) return;
    const today = pageByName(journalTitle(appNow()));
    const id = today?.roots[today.roots.length - 1];
    if (id && docNode(id)) startEditing(id, docNode(id).raw.length);
  };
  return (
    <div class="tag-page-table">
      <ResourceFailure of={groupsResource} what="the tag table" onRetry={() => void refetch()} />
      <Show when={!answer()?.error} fallback={<div role="alert">{t("page-ui-tag-table-couldn-t-load", { error: answer()?.error ?? "" })}</div>}>
        {/* The page's own chrome goes WITH the table: a rejected read shows the failure row
            alone (never a marker strip claiming a database that could not be read). */}
        <TagPageColumns pageName={props.pageName} rows={rowCount()} />
        <SheetTable
          ownerId={`tag-page:${encodeURIComponent(props.pageName)}`}
          rowSource="query"
          groups={answer()?.groups ?? []}
          addRow={addRow}
          addRowLabel={t("page-ui-add-row", { value1: tagRef(props.pageName) })}
          schemaPage={props.pageName}
        />
      </Show>
    </div>
  );
}

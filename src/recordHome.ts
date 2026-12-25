// A record's home (`.plans/lifeos.md` §2.4, ADR 0091): a block's place in time is one
// fact — its **home day** — and the day page is the single physical home for every
// timed ROOT block ("the journal is the time block"). A block whose own fact-time
// names another day moves there (the ONE block, never a copy); a nested child keeps
// its parent's page, and a plan-time (`scheduled`/`deadline`) never moves it — those
// render as projections (ADR 0089). The fact-time anchors, in order, are the
// class-typed `at` (ADR 0088), then `start`, then `date`.
import { admitPageFile, blockProperty, blockWritable, emptyPage, moveBlock, pageByName, pageWritable, node as docNode } from "./document";
import { bindingOwner } from "./owned";
import { journalTitleForDate } from "./journal";
import { blockTagNames } from "./tagIndex";
import { tagSchemaFields } from "./tagSchema";
import { msg } from "./i18n";
import { pushToast } from "./toasts";

/** The property a record's class declares as its timestamp: the LifeOS `at`
 *  (`.plans/lifeos.md` §2.1), and only when the class TYPES it as a date — an
 *  `at=text` column is the user's own field and none of this module's business.
 *  Null when no class tag declares it, and then the block's day is its own. */
export function recordTimestampKey(tagNames: readonly string[]): string | null {
  for (const field of tagSchemaFields(tagNames)) {
    if (field.key.toLowerCase() !== "at") continue;
    if (field.type === "date" || field.type === "datetime") return field.key;
  }
  return null;
}

/** The journal page title a timestamp names, or null when the value is not a whole ISO
 *  date/time. The one reader for every surface that links a date to its day. */
export function timestampDayTitle(raw: string): string | null {
  return journalTitleForDate(raw);
}

/** The fact-time anchors a block's home day may come from, AFTER the class-typed
 *  `at` (ADR 0091): a whole-ISO `start` (a span's first day), then a whole-ISO
 *  `date`. `scheduled`/`deadline` are deliberately absent — they are plan-times,
 *  shown as projections, and never move the block. */
const FACT_TIME_ANCHORS = ["start", "date"] as const;

/** The home day a block's fact-times name, given them in precedence order (`at`
 *  first when the class types it, then `start`, then `date`): the first whole-ISO
 *  value wins (ADR 0091). Null when the block carries no whole-ISO fact-time, and
 *  then its home is the day it already lives on. Pure — the one reader shared by the
 *  move and (later) the day view. */
export function factDayTitle(orderedValues: readonly (string | null | undefined)[]): string | null {
  for (const value of orderedValues) {
    const day = timestampDayTitle(value ?? "");
    if (day) return day;
  }
  return null;
}

/** Move a block to the journal for its own fact-time's day when that is not where
 *  it lives (ADR 0091). Scope: a page ROOT carrying a whole-ISO fact-time — an `at`
 *  as its class types it, or a `start`, or a `date`. A nested child keeps its
 *  parent's page; a plan-time never moves it; a block already on that day does not
 *  move. The day's file is read before it is written (`admitPageFile`: the slot takes
 *  the file the name resolves to, or refuses when another file holds it with unsaved
 *  work), so a missing day is synthesized and an existing one is loaded — never
 *  clobbered. One guarded move, one undo step, and a toast, because a block leaving
 *  the page on screen is something the user must see. Returns whether the block
 *  moved. */
export async function rehomeRecordToTimestampDay(id: string): Promise<boolean> {
  const node = docNode(id);
  if (!node) return false;
  // ADR 0091: only a page ROOT moves — a nested child stays with its parent.
  if (node.parent !== null) return false;
  const atKey = recordTimestampKey(blockTagNames(id));
  const keys = atKey ? [atKey, ...FACT_TIME_ANCHORS] : [...FACT_TIME_ANCHORS];
  const day = factDayTitle(keys.map((key) => blockProperty(id, key)));
  if (!day || day === node.page) return false;
  if (blockProperty(id, "id") === null && node.raw.trim() === "") return false;
  if (!blockWritable(id)) return false;
  const owner = bindingOwner();
  if (!owner()) return false;
  const refusal = await admitPageFile(day, "journal", owner, emptyPage(day, "journal"));
  if (refusal) return false;
  if (!owner()) return false;
  const target = pageByName(day);
  if (!target || target.kind !== "journal" || !pageWritable(day)) return false;
  const moved = await moveBlock(id, null, target.roots.length, day);
  if (moved !== true) return false;
  pushToast(msg("records-moved-to-the-day", { day }), "info");
  return true;
}

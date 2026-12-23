// A record's home (`.plans/lifeos.md` §2.4, ADR 0087): a block whose class declares
// the timestamp (`at=date|datetime`) belongs in the journal page for that timestamp's
// day — "records live on a real page; the tag table collects them, the block never
// leaves its home". The tag table's add-row already creates the record in today's
// journal; this is the other half: a timestamp set to ANOTHER day moves the one block
// there. Never a second copy, never an automatic move of a block whose home is a
// domain page (§2.4's inventory/loan/trip half).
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

/** Move a record to the journal for its timestamp's day when that is not where it
 *  lives. Scope is deliberately narrow: the block must carry a class tag whose schema
 *  declares `at` as a date, hold a whole ISO timestamp, and ALREADY live in a journal
 *  — a block on a domain page keeps its home, and a record whose timestamp still names
 *  its own day does not move. The day's file is read before it is written, through the
 *  door capture and carry use (`admitPageFile`: the slot takes the file the name
 *  resolves to, or refuses when another file holds it with unsaved work), so a missing
 *  day is synthesized and an existing one is loaded — never clobbered. One guarded
 *  move, one undo step, and a toast, because a block leaving the page on screen is
 *  something the user must see. Returns whether the block moved. */
export async function rehomeRecordToTimestampDay(id: string): Promise<boolean> {
  const node = docNode(id);
  if (!node) return false;
  const key = recordTimestampKey(blockTagNames(id));
  if (!key) return false;
  const day = timestampDayTitle(blockProperty(id, key) ?? "");
  if (!day || day === node.page) return false;
  // §2.4: a record on a domain page (inventory, loan, trip) is not re-homed by a column.
  if (pageByName(node.page)?.kind !== "journal") return false;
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

import { msg, t } from "../i18n";
import { blockProperty, formatForBlock, setRaw, setBlockProperty, setSchedule, blockPageReadOnly, withUndoUnit, node as docNode } from "../document";
import { facetsFromDto, facetsOf, inlineText, parseBody, tagIdentityKey, type Facets } from "../render/facets";
import { isRenderHiddenProp } from "../render/block";
import { leadingMarker, nextMarker, setMarker } from "../editor/marker";
import { cycleMarkerSmart, toggleMarkerLabel } from "../editor/repeat";
import { MARKERS } from "../markers";
import { setPriority } from "../editor/format";
import { workflow, timetrackingEnabled, logbookWithSecondSupport } from "../ui";
import type { Inline } from "../render/ast";
import { rebulletedSourceByteToRawByte, utf8ByteLength, utf8ByteToUtf16Offset } from "../render/spans";
import { tagNamesInPropertyValue, tagRef } from "../tags";
import { literalBlockOfLine } from "../editor/literalLines";
import { parseIsoDateLike } from "./typed";
import { rehomeRecordToTimestampDay } from "../recordHome";
import { evaluateFormulaForRow, formulaValueText, liveFormulaRowNode, type FormulaEvalRow } from "./formulaEval";

import { appNow } from "../journal";
import { pushToast } from "../toasts";
export type FieldId =
  | "state"
  | "priority"
  | "scheduled"
  | "deadline"
  | "tags"
  | "page"
  | `prop:${string}`
  | `formula:${string}`;

export interface FieldValue {
  text: string;
  raw?: string;
  /** The members of a list-valued field (tags), exactly as the parser split
   *  them; `raw` is their space-joined spelling and cannot be split back when a
   *  member holds a space. */
  items?: string[];
}

export function isFieldId(value: string): value is FieldId {
  return (
    value === "state" ||
    value === "priority" ||
    value === "scheduled" ||
    value === "deadline" ||
    value === "tags" ||
    value === "page" ||
    value.startsWith("prop:") ||
    value.startsWith("formula:")
  );
}

export function isFormulaField(field: FieldId): field is `formula:${string}` {
  return field.startsWith("formula:");
}

function facetsForBlock(id: string): Facets | null {
  const n = docNode(id);
  return n ? facetsOf(n.raw, formatForBlock(id)) : null;
}

type GroupKeyInput = string | FormulaEvalRow;
interface GroupKeysOptions {
  formulas?: ReadonlyMap<string, string>;
  now?: Date;
}

function facetsForInput(input: GroupKeyInput): Facets | null {
  const id = typeof input === "string" ? input : input.id;
  const n = typeof input === "string" ? docNode(id) : liveFormulaRowNode(input, "mount");
  if (n) return facetsOf(n.raw, formatForBlock(id));
  return typeof input === "string" || !input.dto ? null : facetsFromDto(input.dto);
}

function tagSetHas(f: Facets, tag: string): boolean {
  const key = tagIdentityKey(tag);
  return f.tags.some((t) => tagIdentityKey(t) === key);
}

function visitTagInlines(inlines: readonly Inline[], fn: (tag: Extract<Inline, { k: "tag" }>) => boolean): boolean {
  for (const i of inlines) {
    if (i.k === "tag") {
      if (fn(i)) return true;
      if (visitTagInlines(i.children, fn)) return true;
    } else if (i.k === "emphasis" || i.k === "subscript" || i.k === "superscript") {
      if (visitTagInlines(i.children, fn)) return true;
    } else if (i.k === "link" && i.label) {
      if (visitTagInlines(i.label, fn)) return true;
    }
  }
  return false;
}

function firstLineByteLength(raw: string): number {
  const nl = raw.indexOf("\n");
  return utf8ByteLength(nl === -1 ? raw : raw.slice(0, nl));
}

function firstLineTagRange(raw: string, tag: string): [number, number] | null {
  const key = tagIdentityKey(tag);
  const firstLineEnd = firstLineByteLength(raw);
  let found: [number, number] | null = null;
  for (const b of parseBody(raw, "md")) {
    if (!("inline" in b) || !Array.isArray(b.inline)) continue;
    if (visitTagInlines(b.inline, (i) => {
      if (!i.span || tagIdentityKey(inlineText(i.children)) !== key) return false;
      const start = rebulletedSourceByteToRawByte(raw, i.span[0]);
      const end = rebulletedSourceByteToRawByte(raw, i.span[1]);
      if (start < end && end <= firstLineEnd) {
        found = [start, end];
        return true;
      }
      return false;
    })) break;
  }
  return found;
}

function normalizeFirstLineCut(raw: string, cutAt: number): string {
  const nl = raw.indexOf("\n");
  const lineEnd = nl === -1 ? raw.length : nl;
  let line = raw.slice(0, lineEnd);
  const rest = raw.slice(lineEnd);
  const pos = Math.min(cutAt, line.length);
  const left = line.slice(0, pos);
  const right = line.slice(pos);
  const leftWs = /[ \t]*$/.exec(left)?.[0] ?? "";
  const rightWs = /^[ \t]*/.exec(right)?.[0] ?? "";
  if (leftWs || rightWs) {
    const before = left.slice(0, left.length - leftWs.length);
    const after = right.slice(rightWs.length);
    if (before && after) line = `${before} ${after}`;
    else if (!before && left.length > 0 && after) line = `${left}${after}`;
    else line = `${before}${after}`;
  }
  line = line.replace(/[ \t]+$/, "");
  return `${line}${rest}`;
}

function removeTagFromRaw(raw: string, tag: string): string | null {
  const range = firstLineTagRange(raw, tag);
  if (!range) return null;
  const [startByte, endByte] = range;
  const start = utf8ByteToUtf16Offset(raw, startByte);
  const end = utf8ByteToUtf16Offset(raw, endByte);
  return normalizeFirstLineCut(raw.slice(0, start) + raw.slice(end), start);
}

function addTagToRaw(raw: string, tag: string): string {
  const nl = raw.indexOf("\n");
  const lineEnd = nl === -1 ? raw.length : nl;
  const first = raw.slice(0, lineEnd).replace(/[ \t]+$/, "");
  const rest = raw.slice(lineEnd);
  return `${first}${first ? " " : ""}${tagRef(tag)}${rest}`;
}

/** Cut `[start,end)` out of a block's raw — an editor's typed trigger, e.g. the `#te` the `#`
 *  picker consumed (ADR 0095) — and normalize the whitespace the cut left behind with the ONE
 *  rule {@link writeTagDelta}'s removal uses (never a doubled or trailing space where the trigger
 *  was). O(raw). */
export function cutTriggerText(raw: string, start: number, end: number): string {
  return normalizeFirstLineCut(raw.slice(0, start) + raw.slice(end), start);
}

/** Take ONE tag off a block of EITHER spelling: the `tags::` item it holds (via
 *  {@link writeTagPropertyDelta}) if it has one, else the inline `#tag` in its text (via
 *  {@link writeTagDelta} — the only path that can reach text). A block may carry the same tag in
 *  both; the property item goes first, then the text is not left holding a tag the caller thinks
 *  it removed. False when neither spelling holds it (or the write refused). O(items + raw). */
export function removeTagAnywhere(id: string, tag: string): boolean {
  const name = bareTagName(tag).toLowerCase();
  const holds = tagPropertyItems(id).some((item) => propertyItemName(item).toLowerCase() === name);
  return holds ? writeTagPropertyDelta(id, { remove: tag }) : writeTagDelta(id, { remove: tag });
}

/** Move ONE tag on a block from `from` to `to`: `from` goes wherever it lives (the `tags::` item
 *  or the inline `#tag`) and `to` is written as the block's own property (ADR 0095). ONE undo
 *  unit for the two, so a board card move or a tags-editor swap is one Ctrl+Z (ADR 0027's board
 *  delta, amended: the target is a property, the source is removed from either spelling). */
export function moveTagOnBlock(id: string, from: string, to: string): boolean {
  const n = docNode(id);
  if (!n) return false;
  return withUndoUnit("sheet:tag-move", [n.page], () => {
    if (!removeTagAnywhere(id, from)) return false;
    return writeTagPropertyDelta(id, { add: to });
  });
}

export function fieldIdsForBlocks(ids: readonly string[], opts: { includePage?: boolean } = {}): FieldId[] {
  const out: FieldId[] = [];
  const props: FieldId[] = [];
  const propSeen = new Set<string>();
  let hasState = false;
  let hasPriority = false;
  let hasScheduled = false;
  let hasDeadline = false;
  let hasTags = false;

  for (const id of ids) {
    const f = facetsForBlock(id);
    if (!f) continue;
    hasState ||= !!f.marker;
    hasPriority ||= !!f.priority;
    hasScheduled ||= !!f.scheduled;
    hasDeadline ||= !!f.deadline;
    hasTags ||= f.tags.length > 0;
    for (const [key] of f.properties) {
      if (isRenderHiddenProp(key)) continue;
      // A `tags::` row IS the block's tag facet (the projection reads it, crates/tine-core
      // doc.rs), so it belongs to the builtin `tags` column: a `prop:tags` text column would be a
      // second, worse view of the same row — the tag chips below already edit it (ADR 0087).
      if (key.trim().toLowerCase() === "tags") continue;
      const field: FieldId = `prop:${key}`;
      if (!propSeen.has(field)) {
        propSeen.add(field);
        props.push(field);
      }
    }
  }

  if (hasState) out.push("state");
  if (hasPriority) out.push("priority");
  if (hasScheduled) out.push("scheduled");
  if (hasDeadline) out.push("deadline");
  if (hasTags) out.push("tags");
  out.push(...props);
  if (opts.includePage) out.push("page");
  return out;
}

export function boardGroupByOptions(ownerId: string): FieldId[] {
  const out: FieldId[] = ["state", "priority", "tags"];
  const seen = new Set<FieldId>(out);
  for (const field of fieldIdsForBlocks(docNode(ownerId)?.children ?? [])) {
    if (!field.startsWith("prop:") || seen.has(field)) continue;
    seen.add(field);
    out.push(field);
  }
  return out;
}

export function fieldLabel(field: FieldId): string {
  if (field.startsWith("prop:")) return field.slice(5);
  if (isFormulaField(field)) return field.slice("formula:".length);
  if (field === "state") return t("sheet-prose-state");
  if (field === "priority") return t("sheet-prose-priority");
  if (field === "scheduled") return t("sheet-prose-scheduled");
  if (field === "deadline") return t("sheet-prose-deadline");
  if (field === "tags") return t("sheet-prose-tags");
  return t("sheet-prose-page");
}

/** One field's value from a block's facets: the single reader behind both the
 *  live-document and the DTO row paths (formulas, tables, static export). */
export function fieldValueFromFacets(f: Facets, field: FieldId, page: string): FieldValue | null {
  switch (field) {
    case "state":
      return f.marker ? { text: f.marker, raw: f.marker } : null;
    case "priority":
      return f.priority ? { text: `[#${f.priority}]`, raw: f.priority } : null;
    case "scheduled":
      return f.scheduled ? { text: f.scheduled, raw: f.scheduled } : null;
    case "deadline":
      return f.deadline ? { text: f.deadline, raw: f.deadline } : null;
    case "tags":
      return f.tags.length ? { text: f.tags.map((t) => `#${t}`).join(" "), raw: f.tags.join(" "), items: [...f.tags] } : null;
    case "page":
      return { text: page, raw: page };
    default: {
      const key = field.slice(5);
      const found = f.properties.find(([k]) => k === key);
      return found ? { text: found[1], raw: found[1] } : null;
    }
  }
}

export function readField(id: string, field: FieldId): FieldValue | null {
  if (isFormulaField(field)) return null;
  const n = docNode(id);
  const f = facetsForBlock(id);
  if (!n || !f) return null;
  return fieldValueFromFacets(f, field, n.page);
}


export function writeField(id: string, field: FieldId, value: string): boolean {
  if (isFormulaField(field)) return false;
  const n = docNode(id);
  if (!n) return false;
  if (blockPageReadOnly(id)) return false; // org round-trip gate (review finding)
  const trimmed = value.trim();

  if (field === "state") {
    const target = trimmed && MARKERS.includes(trimmed as (typeof MARKERS)[number]) ? trimmed : null;
    const cur = leadingMarker(n.raw);
    let raw: string;
    if (target && target === nextMarker(cur, workflow())) {
      raw = cycleMarkerSmart(n.raw, workflow(), formatForBlock(id), {
        format: formatForBlock(id),
        enabled: timetrackingEnabled(),
        withSeconds: logbookWithSecondSupport(),
      }).raw;
      // cycleMarkerSmart already baked the LOGBOOK/timetracking transition in --
      // letting setRaw apply it AGAIN wrote a duplicate (never-closed) CLOCK
      // entry on every kanban card move (review finding, validated).
      if (raw !== n.raw) setRaw(id, raw, { timetracking: false });
    } else {
      // Direct set (non-adjacent state): setRaw's own applyMarkerTransition is
      // the ONE place the clock transition applies.
      raw = setMarker(n.raw, target);
      if (raw !== n.raw) setRaw(id, raw);
    }
    return true;
  }

  if (field === "priority") {
    setRaw(id, setPriorityRaw(n.raw, trimmed === "A" || trimmed === "B" || trimmed === "C" ? trimmed : null), {
      timetracking: false,
    });
    return true;
  }

  if (field === "scheduled" || field === "deadline") {
    const date = trimmed ? parseIsoDateLike(trimmed) : null;
    if (trimmed && !date) return false;
    setSchedule(id, field, date);
    return true;
  }

  if (field.startsWith("prop:")) {
    setBlockProperty(id, field.slice(5), trimmed ? trimmed : null);
    // A record's home follows its timestamp (§2.4): the guarded write is the one moment
    // the day is known, so the move is asked for from here — never guessed at creation,
    // and never for a block whose home is a domain page. Fire-and-forget: the value is
    // already written, and a refused or unnecessary move changes nothing.
    void rehomeRecordToTimestampDay(id);
    return true;
  }

  return false;
}

/** The user-facing door for a cell edit: `writeField`, and a refusal (read-only
 * page, vanished row, a value this column cannot take) is SHOWN with the
 * rejected text, never a silently closed input (I-9). Same cost as writeField. */
export function writeFieldVisibly(id: string, field: FieldId, value: string): boolean {
  const written = writeField(id, field, value);
  if (!written) {
    const shown = value.trim().slice(0, 60);
    pushToast(msg("sheet-cell-refused", { value: shown, hasValue: shown ? 1 : 0 }), "error");
  }
  return written;
}

export function writeTagDelta(id: string, delta: { add?: string; remove?: string }): boolean {
  const n = docNode(id);
  if (!n) return false;
  if (blockPageReadOnly(id)) return false;
  if (formatForBlock(id) !== "md") return false;

  const remove = delta.remove?.trim() || undefined;
  const add = delta.add?.trim() || undefined;
  if (!remove && !add) return false;

  let raw = n.raw;
  if (remove) {
    // The first line may carry the same tag more than once — cut until gone
    // (a single cut would return true while the block still carries the tag;
    // Phase-6 review finding, validated).
    let next = removeTagFromRaw(raw, remove);
    if (next == null) return false;
    while (next != null) {
      raw = next;
      next = removeTagFromRaw(raw, remove);
    }
  }

  if (add && !tagSetHas(facetsOf(raw, "md"), add)) raw = addTagToRaw(raw, add);

  if (raw !== n.raw) {
    withUndoUnit("sheet:tag-move", [n.page], () => {
      setRaw(id, raw, { timetracking: false });
    });
  }
  return true;
}

/** The tags column, however it is spelled: the builtin field, or the same
 *  property named in a `tine.fields::` schema, which yields `prop:tags`. Property
 *  keys are case-folded on the way in, so `prop:Tags` is the same column. */
export function isTagsFieldId(field: string): boolean {
  return field === "tags" || field.toLowerCase() === "prop:tags";
}

/** One `tags::` item's own name, however the item is spelled (`A`, `[[A B]]`, `#A`) —
 *  `tags.ts` is the ONE reader for the property's spelling, applied to one comma item. O(item). */
function propertyItemName(item: string): string {
  return tagNamesInPropertyValue(item)[0] ?? "";
}

/** The block's `tags::` items AS WRITTEN, so a write-back keeps every other item's own
 *  spelling (a `[[A B]]` must never come back as two tags). O(value). */
function tagPropertyItems(id: string): string[] {
  return (blockProperty(id, "tags") ?? "").split(",").map((each) => each.trim()).filter(Boolean);
}

/** A tag NAME from a caller's spelling: `#A` → `A`, `#[[A B]]`/`[[A B]]` → `A B`, `A` → `A`.
 *  Spaces survive (a bracketed name is one name), so the writer's comparison is the reader's. */
function bareTagName(tag: string): string {
  const trimmed = tag.trim().replace(/^#+/, "");
  return trimmed.startsWith("[[") && trimmed.endsWith("]]") ? trimmed.slice(2, -2).trim() : trimmed;
}

/** The `tags::` spelling of {@link writeTagDelta}: the same add/remove delta, written as the
 *  block's OWN PROPERTY instead of into its text (ADR 0095 — nothing places `#tag` in a
 *  sentence). Sibling of that function on purpose: one delta shape, two spellings, and a caller
 *  (the tags editor, the sheet's tag cell, a board move, the `#` picker) chooses which.
 *
 *  The property keeps every other item as it was written (`[[A B]]` stays bracketed); the tag
 *  name is compared with the property's own reader, so both spellings name the same tag. Returns
 *  false when there is no block, the page is read-only, or the delta names nothing — true
 *  otherwise, including a no-op (adding a tag the block already carries). O(items). */
export function writeTagPropertyDelta(id: string, delta: { add?: string; remove?: string }): boolean {
  const n = docNode(id);
  if (!n) return false;
  if (blockPageReadOnly(id)) return false;
  const add = delta.add === undefined ? null : bareTagName(delta.add);
  const remove = delta.remove === undefined ? null : bareTagName(delta.remove);
  if (!add && !remove) return false;
  const items = tagPropertyItems(id);
  const key = (item: string) => propertyItemName(item).toLowerCase();
  let next = items;
  if (remove) next = next.filter((item) => key(item) !== remove.toLowerCase());
  if (add && !next.some((item) => key(item) === add.toLowerCase())) next = [...next, tagRef(add).slice(1)];
  if (next.length === items.length && next.every((item, at) => item === items[at])) return true;
  setBlockProperty(id, "tags", next.join(", ") || null);
  return true;
}

/** A state-cell label click: OG's two-state toggle, never the keyboard cycle. */
export function toggleStateMarkerLabel(id: string): boolean {
  if (blockPageReadOnly(id)) return false;
  const n = docNode(id);
  if (!n) return false;
  const raw = toggleMarkerLabel(n.raw, {
    format: formatForBlock(id),
    enabled: timetrackingEnabled(),
    withSeconds: logbookWithSecondSupport(),
  });
  if (raw === null) return false;
  setRaw(id, raw, { timetracking: false });
  return true;
}

export function cycleField(id: string, field: "state" | "priority"): boolean {
  if (blockPageReadOnly(id)) return false; // org round-trip gate
  const n = docNode(id);
  if (!n) return false;
  if (field === "state") {
    const raw = cycleMarkerSmart(n.raw, workflow(), formatForBlock(id), {
      format: formatForBlock(id),
      enabled: timetrackingEnabled(),
      withSeconds: logbookWithSecondSupport(),
    }).raw;
    setRaw(id, raw, { timetracking: false });
    return true;
  }
  const cur = facetsForBlock(id)?.priority ?? null;
  const next = cur === "A" ? "B" : cur === "B" ? "C" : cur === "C" ? null : "A";
  return writeField(id, "priority", next ?? "");
}

export function groupKeyForBlock(id: string, field: FieldId): string | null {
  if (isFormulaField(field)) return null;
  const v = readField(id, field);
  if (!v) return null;
  if (field === "priority" || field === "state") return v.raw ?? v.text;
  if (field.startsWith("prop:")) return v.raw ?? v.text;
  return v.text || null;
}

export function groupKeysForBlock(input: GroupKeyInput, field: FieldId, opts: GroupKeysOptions = {}): (string | null)[] {
  if (isFormulaField(field)) {
    const formulas = opts.formulas;
    if (!formulas) return [null];
    const id = typeof input === "string" ? input : input.id;
    const page = typeof input === "string" ? docNode(id)?.page ?? "" : input.page;
    const value = evaluateFormulaForRow(
      { id, page, kind: typeof input === "string" ? undefined : input.kind, dto: typeof input === "string" ? undefined : input.dto },
      field.slice("formula:".length),
      formulas,
      opts.now ?? appNow()
    );
    if (value.kind === "error") return ["(error)"];
    if (value.kind === "null") return [null];
    return [formulaValueText(value) || null];
  }
  if (field === "tags") {
    const f = facetsForInput(input);
    return f && f.tags.length > 0 ? f.tags : [null];
  }

  const id = typeof input === "string" ? input : input.id;
  if (typeof input === "string" ? docNode(id) : liveFormulaRowNode(input, "mount")) return [groupKeyForBlock(id, field)];

  const f = facetsForInput(input);
  if (!f) return [null];
  if (field === "state") return [f.marker];
  if (field === "priority") return [f.priority];
  if (field === "scheduled") return [f.scheduled];
  if (field === "deadline") return [f.deadline];
  if (field === "page") return [typeof input === "string" ? null : input.page ?? null];
  const key = field.slice(5);
  return [f.properties.find(([k]) => k === key)?.[1] ?? null];
}

function setPriorityRaw(raw: string, level: "A" | "B" | "C" | null): string {
  // A block whose first line opens a code/src block has no title to carry a
  // priority; prefixing it would stop the fence opening (C3 L16).
  return literalBlockOfLine(raw)[0] !== -1 ? raw : setPriority(raw, level);
}

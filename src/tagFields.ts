// What a tag PUTS ON a record — and takes back (ADR 0093).
//
// A tag page declares the fields its records have (`tine.fields::`) and the value each STARTS at
// (`tine.defaults::`, read by `src/tagSchema.ts`). Adding a tag to a block therefore adds those
// fields, at their declared starting value — `false` for a checkbox the tag declares with none, and
// the substrate's own facet for a declared `deadline`/`state`/`priority`/`scheduled`. A field with
// no starting value has NO value to write, and in this substrate a blank value REMOVES a property
// line (`editor/properties.ts` `upsertPropertyLine`, ADR 0026), so such a field stays an offer in the
// properties panel rather than an empty line in the file; give it a default on the tag page and it is
// written from then on.
//
// Removing the tag takes back exactly what the tag gave: a field it declares that still holds the
// value the tag seeded, and that no REMAINING tag declares. A value the person wrote, and a key
// another tag still covers, both stay — removing a tag never deletes anyone's data.
//
// Both gestures ride the caller's OWN guarded tag write plus the guarded property write
// (`setBlockProperty`), inside ONE undo unit, so Ctrl+Z returns the tag and its properties
// together (nested units join: store.ts `withUndoUnit`). Nothing here writes raw text itself.
import { blockProperty, formatForBlock, node as docNode, pageByName, setBlockProperty, withUndoUnit } from "./document";
import { propertyKeyNorm } from "./render/block";
import { inlineTagsOf } from "./render/facets";
import { readField, writeField, writeTagDelta, writeTagPropertyDelta } from "./sheet/fields";
import { tagSchemaBuiltins, tagSchemaFields, type SeedableBuiltin, type TagSchemaField } from "./tagSchema";

/** One field a tag gives a record: a property LINE or one of the substrate's own FACETS, with the
 *  value the record starts at — or null when the tag declares no starting value, which is nothing to
 *  write (see the note above). */
export type TagSeed =
  | { kind: "property-line"; key: string; value: string | null }
  | { kind: "builtin-facet"; field: SeedableBuiltin; value: string | null };

/** The value a tag STARTS a declared PROPERTY at: the tag's declared default, or `false` for a
 *  checkbox declined without one (a declared box is a box, and `false` is a value where a blank is
 *  a removal). Null when the tag declares neither. O(1). */
function seedValueOf(field: TagSchemaField): string | null {
  const declared = field.defaultValue?.trim();
  if (declared) return declared;
  return field.type === "checkbox" ? "false" : null;
}

/** What adding `tag` gives a block: every field the tag declares, with the value it starts at, in
 *  schema order (declared built-in fields included, in the order the tag declares them). A PROPERTY
 *  and one of the substrate's own four seedable fields alike seed only when the tag DECLARES them
 *  (the tag page's row shows + until it does), and a built-in seeds from a declared starting value
 *  alone — there is no blank marker, plan or priority to invent, which is why a tag that wants every
 *  record to start with a Deadline declares one AND says where it starts. */
export function tagSeedValues(tag: string): readonly TagSeed[] {
  const seeds: TagSeed[] = tagSchemaFields([tag]).map((field): TagSeed => ({ kind: "property-line", key: field.key, value: seedValueOf(field) }));
  for (const field of tagSchemaBuiltins([tag])) {
    const value = field.defaultValue?.trim();
    if (value) seeds.push({ kind: "builtin-facet", field: field.field, value });
  }
  return seeds;
}

/** The day a planning facet names, whatever tail OG adds (`2026-07-08 Wed 09:00 .+1w`): the part a
 *  seeded default is compared with, because the file's facet and the tag's ISO default spell the
 *  same day differently. O(length). */
function leadingDay(text: string): string {
  return /^\s*(\d{4}-\d{2}-\d{2})/.exec(text)?.[1] ?? text.trim();
}

/** Whether a built-in field still holds what the tag seeded: a plan date compares by the DAY it
 *  names, a marker and a priority as written. O(1). */
function holdsSeededBuiltin(held: string, field: SeedableBuiltin, seeded: string): boolean {
  return field === "scheduled" || field === "deadline" ? leadingDay(held) === leadingDay(seeded) : held.trim() === seeded;
}

/** Give the block the fields `tag` declares, each at its starting value, never overwriting one the
 *  block already carries: a tag DESCRIBES the record, it does not reset it. Returns how many were
 *  written. O(schema); every write goes through a guarded writer — the property writer for a
 *  property, the sheet's field write for a marker, a priority or a plan date. */
function seedTagFields(id: string, tag: string): number {
  let written = 0;
  for (const seed of tagSeedValues(tag)) {
    if (seed.value === null) continue;
    if (seed.kind === "property-line") {
      if (blockProperty(id, seed.key) !== null) continue;
      setBlockProperty(id, seed.key, seed.value);
    } else {
      if (readField(id, seed.field) !== null) continue;
      writeField(id, seed.field, seed.value);
    }
    written += 1;
  }
  return written;
}

/** Take back the fields `tag` gave the block: the ones IT declares that still hold the value it
 *  seeded. `remaining` are the tags the block keeps — a field one of them declares is never
 *  dropped, so a property shared by two tags outlives either removal. Returns how many were
 *  removed. O(schema of both sides). */
function dropTagFields(id: string, tag: string, remaining: readonly string[]): number {
  const keptProperties = new Set(tagSchemaFields(remaining).map((field) => propertyKeyNorm(field.key)));
  // A built-in another tag still starts is not taken back either: it asks for the same field, so the
  // field belongs to that tag now (its declared starting value included).
  const keptBuiltins = new Set<SeedableBuiltin>();
  for (const other of remaining) {
    for (const seed of tagSeedValues(other)) if (seed.kind === "builtin-facet") keptBuiltins.add(seed.field);
  }
  let removed = 0;
  for (const seed of tagSeedValues(tag)) {
    if (seed.value === null) continue;
    if (seed.kind === "property-line") {
      if (keptProperties.has(propertyKeyNorm(seed.key))) continue;
      const held = blockProperty(id, seed.key);
      if (held === null || held.trim() !== seed.value) continue; // absent, or a value the person wrote
      setBlockProperty(id, seed.key, null);
    } else {
      if (keptBuiltins.has(seed.field)) continue;
      const held = readField(id, seed.field);
      if (!held || !holdsSeededBuiltin(held.text, seed.field, seed.value)) continue;
      writeField(id, seed.field, "");
    }
    removed += 1;
  }
  return removed;
}

/** Add `tag` to the block through the caller's own guarded tag write, then give it the properties
 *  the tag declares (ADR 0093) — one undo unit for both. False when the tag write refused, so a
 *  refused tag never leaves properties behind. */
export function addTagWithFields(id: string, tag: string, add: () => boolean): boolean {
  const node = docNode(id);
  if (!node) return false;
  return withUndoUnit("tag:add-fields", [node.page], () => {
    if (!add()) return false;
    seedTagFields(id, tag);
    return true;
  });
}

/** Remove `tag` from the block through the caller's own guarded write and take back the properties
 *  it gave (ADR 0093) — one undo unit for both. `remaining` are the tags the block keeps once the
 *  removal has happened. */
export function removeTagWithFields(
  id: string,
  tag: string,
  remaining: readonly string[],
  remove: () => boolean,
): boolean {
  const node = docNode(id);
  if (!node) return false;
  return withUndoUnit("tag:remove-fields", [node.page], () => {
    if (!remove()) return false;
    dropTagFields(id, tag, remaining);
    return true;
  });
}

/** The tags a block spells INSIDE its own sentence — `#tag` / `#[[Work Meals]]` — in file order,
 *  deduplicated case-insensitively (the identity the tag write uses). ADR 0095 keeps the app from
 *  WRITING that spelling, but a file, or a block written before it, may still carry one, and this
 *  is the list a gesture offers to convert. O(block), one parse. */
export function inlineTagNames(id: string): string[] {
  const block = docNode(id);
  if (!block) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const tag of inlineTagsOf(block.raw, formatForBlock(id))) {
    const name = tag.replace(/^#+/, "");
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      out.push(name);
    }
  }
  return out;
}

/** Move every tag the block spells in its sentence into its own `tags::` property (ADR 0095's
 *  spelling, the one the panel and the chips edit): the inline occurrence is cut, the property
 *  gains the tag, and the tag's declared fields are given (ADR 0093) — ONE undo unit, so Ctrl+Z
 *  puts the `#tag` back in the sentence. Returns how many tags moved.
 *
 *  This is the one gesture that rewrites a person's prose, so it runs ONLY from that person's own
 *  explicit action (the block's menu) — never on save, never on open. `writeTagDelta` refuses a
 *  block that does not spell the tag inline, which is what keeps a `tags::`-only tag untouched. */
export function moveInlineTagsToProperty(id: string): number {
  const node = docNode(id);
  if (!node) return 0;
  // The inline spelling is Markdown's (`writeTagDelta` owns the cut and refuses others), so an Org
  // block keeps its inline tag.
  if (formatForBlock(id) !== "md") return 0;
  const inline = inlineTagNames(id);
  if (!inline.length) return 0;
  return withUndoUnit("tag:inline-to-property", [node.page], () => {
    let moved = 0;
    for (const tag of inline) {
      // The cut is the test: a tag the sentence does not spell inline is left alone.
      if (!writeTagDelta(id, { remove: tag })) continue;
      if (!writeTagPropertyDelta(id, { add: tag })) continue;
      seedTagFields(id, tag);
      moved += 1;
    }
    return moved;
  });
}

/** Every block on `page` that still SPELLS a tag in its sentence gets that tag moved onto the
 *  block's own line (ADR 0096), in ONE undo unit for the whole page — so a graph whose prose
 *  predates ADR 0095 converts once, as it is read, instead of a click per block. Idempotent: a page
 *  that spells none reports 0 and writes nothing, so it is safe to run on every admission. Cost
 *  O(blocks on the page), and each block's parse is skipped unless its text holds a `#`. */
export function convertPageInlineTags(page: string): number {
  // The page's blocks come through the document barrel's own accessors (`pageByName`, `node`): a
  // module outside `document/` may not reach for `doc` itself (guard I-11).
  const ids: string[] = [];
  const visit = (id: string) => {
    const node = docNode(id);
    if (!node) return;
    ids.push(id);
    for (const child of node.children) visit(child);
  };
  for (const root of pageByName(page)?.roots ?? []) visit(root);
  // Which blocks still SPELL one, decided before any unit opens: a page that spells none must push
  // no undo entry at all, or merely opening a page would cost the person a Ctrl+Z.
  const spelling = ids.filter((id) => inlineTagNames(id).length > 0);
  if (!spelling.length) return 0;
  return withUndoUnit("tag:inline-to-property", [page], () => {
    let moved = 0;
    for (const id of spelling) moved += moveInlineTagsToProperty(id);
    return moved;
  });
}


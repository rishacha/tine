// What a block's TAGS declare: each tag page's `tine.fields::` schema and the starting value of
// each field (`tine.defaults::`) — the ADR 0026/0087 grammar, and the reader for both. The
// panel OFFERS these fields, and adding a tag WRITES the ones that carry a starting value
// (ADR 0093, `src/tagFields.ts` — that module owns the writing; this one only reads).
//
// A blank is not a value in this substrate: the one property writer removes an empty value
// (`editor/properties.ts` `upsertPropertyLine`, ADR 0026's rule), so a field with no declared
// default has no value to write and stays an offer.
import { readPageProperty } from "./document";
import { parseFields, scalarSafe, visitFieldSchema, type FieldSpec } from "./sheet/config";
import { tagPageName } from "./tagColors";

/** The schema property a page declares: `tine.fields:: name=type;…`. */
export const SCHEMA_FIELDS_PROP = "tine.fields";

/** The starting values a tag declares: `tine.defaults:: name=value;…` — one line beside the
 *  schema, same `k=v` family and the same scalar rule, so a tag's fields and what they start at
 *  are one declaration. Read by {@link tagSchemaFields} and written by
 *  `sheet/tagSchemaWrites.ts`. */
export const TAG_DEFAULTS_PROP = "tine.defaults";

/** One property a tag declares, the tag that declared it, and the value a record STARTS at. The
 *  type is the declared field type: it says whether a value is a date (a record's timestamp), a
 *  link, a list — the panel and the home rule both need that, not just the key. */
export interface TagSchemaField {
  key: string;
  tag: string;
  type: FieldSpec["type"];
  /** The tag's declared starting value (`tine.defaults:: key=value`), or null when the tag
   *  declares none — the field is then offered, never written (a blank value removes a property
   *  line rather than adding one). */
  defaultValue: string | null;
}

/** The `key=value;…` defaults of one tag's page, keyed by its normalized (lowercased) key. An
 *  entry with no value declares nothing and is dropped, as a malformed one is: a default that
 *  cannot be a scalar value is not a default. O(value bytes). */
export function parseTagDefaults(value: string): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  visitFieldSchema(value, (_segment, _index, name, _keyStart, valueStart) => {
    const text = _segment.slice(valueStart).trim();
    if (!name || !text || !scalarSafe(name) || !scalarSafe(text)) return;
    const key = name.toLowerCase();
    if (!out.has(key)) out.set(key, text);
  });
  return out;
}

/** Write defaults back as one `key=value;…` line, in insertion order. O(entries). */
export function serializeTagDefaults(defaults: ReadonlyMap<string, string>): string {
  return [...defaults.entries()]
    .filter(([key, text]) => !!key.trim() && !!text.trim() && scalarSafe(key) && scalarSafe(text))
    .map(([key, text]) => `${key.trim()}=${text.trim()}`)
    .join(";");
}

/** The built-in sheet fields a tag may declare that a RECORD can still be given — the substrate's
 *  own fields with a control of their own: a marker, a priority, a plan date. `tags` is not here
 *  (the block's panel already shows and edits the block's tags) and neither is `page` (a record's
 *  page is where it lives, never a value to write). */
export const SEEDABLE_BUILTINS = ["state", "priority", "scheduled", "deadline"] as const;

/** One of the built-ins above. */
export type SeedableBuiltin = (typeof SEEDABLE_BUILTINS)[number];

/** One BUILT-IN field a tag declares (`tine.fields:: deadline=deadline`), and the value a record of
 *  it starts at (`tine.defaults:: deadline=2026-12-31`), or null when the tag declares none. A
 *  built-in is not a property line: it is written through the sheet's field write (`writeField`),
 *  which is the ONE path that knows how a marker, a priority and a plan date are spelled. */
export interface TagBuiltinField {
  field: SeedableBuiltin;
  tag: string;
  defaultValue: string | null;
}

/** The key a field's starting value is stored under — the property name for `prop:<name>`, the
 *  field's own name for a seedable built-in — or null when a starting value means nothing for it
 *  (`page` is where a record lives, and a block's `tags` are edited on the block itself). ONE rule,
 *  read by the tag page's editor and by the writer so the two cannot disagree. O(1). */
export function tagDefaultKey(field: string): string | null {
  if (field.startsWith("prop:")) return field.slice("prop:".length).trim().toLowerCase() || null;
  return (SEEDABLE_BUILTINS as readonly string[]).includes(field) ? field : null;
}

/** The union of the built-in fields a block's tags declare, in tag order; the first tag to declare
 *  one owns it, exactly as with a property. O(schema). */
export function tagSchemaBuiltins(tags: readonly string[]): TagBuiltinField[] {
  const out: TagBuiltinField[] = [];
  const seen = new Set<string>();
  for (const tag of tags) {
    const page = tagPageName(tag);
    const declared = readPageProperty(page, SCHEMA_FIELDS_PROP)?.trim();
    if (!declared) continue;
    const defaults = parseTagDefaults(readPageProperty(page, TAG_DEFAULTS_PROP)?.trim() ?? "");
    for (const spec of parseFields(declared)) {
      if (!(SEEDABLE_BUILTINS as readonly string[]).includes(spec.field) || seen.has(spec.field)) continue;
      seen.add(spec.field);
      out.push({ field: spec.field as SeedableBuiltin, tag, defaultValue: defaults.get(spec.field) ?? null });
    }
  }
  return out;
}

/** The union of every tag's declared fields, in tag order and then schema order. The
 *  first tag to declare a key owns it, so a block tagged `#Expense #Business` sees each
 *  key once, and built-in sheet fields (`state`, `priority`, `tags`, `page`) are not
 *  properties and are never offered. */
export function tagSchemaFields(tags: readonly string[]): TagSchemaField[] {
  const out: TagSchemaField[] = [];
  const seen = new Set<string>();
  for (const tag of tags) {
    const page = tagPageName(tag);
    const declared = readPageProperty(page, SCHEMA_FIELDS_PROP)?.trim();
    if (!declared) continue;
    const defaults = parseTagDefaults(readPageProperty(page, TAG_DEFAULTS_PROP)?.trim() ?? "");
    for (const spec of parseFields(declared)) {
      // A `tine.fields::` entry is a sheet field id: `prop:<name>` for a property.
      if (!spec.field.startsWith("prop:")) continue;
      const key = spec.field.slice("prop:".length).trim();
      const norm = key.toLowerCase();
      if (!key || seen.has(norm)) continue;
      seen.add(norm);
      out.push({ key, tag, type: spec.type, defaultValue: defaults.get(norm) ?? null });
    }
  }
  return out;
}

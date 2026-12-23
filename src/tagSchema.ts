// What a block's TAGS declare: each tag page's `tine.fields::` schema
// (`.plans/lifeos.md` §2.1, ADR 0087), offered — never written — as add-options in the
// block's property panel. A tag is a class; the class says which columns a record of it
// has, and the panel offers them. Nothing here writes a property (ADR 0085's principle:
// a schema describes what is there, it does not create it).
import { readPageProperty } from "./document";
import { parseFields, type FieldSpec } from "./sheet/config";
import { tagPageName } from "./tagColors";

/** The schema property a page declares: `tine.fields:: name=type;…`. */
export const SCHEMA_FIELDS_PROP = "tine.fields";

/** One property a tag declares, and the tag that declared it. The type is the declared
 *  field type: it says whether a value is a date (a record's timestamp), a link, a
 *  list — the panel and the home rule both need that, not just the key. */
export interface TagSchemaField {
  key: string;
  tag: string;
  type: FieldSpec["type"];
}

/** The union of every tag's declared fields, in tag order and then schema order. The
 *  first tag to declare a key owns it, so a block tagged `#Expense #Business` sees each
 *  key once, and built-in sheet fields (`state`, `priority`, `tags`, `page`) are not
 *  properties and are never offered. */
export function tagSchemaFields(tags: readonly string[]): TagSchemaField[] {
  const out: TagSchemaField[] = [];
  const seen = new Set<string>();
  for (const tag of tags) {
    const declared = readPageProperty(tagPageName(tag), SCHEMA_FIELDS_PROP)?.trim();
    if (!declared) continue;
    for (const spec of parseFields(declared)) {
      // A `tine.fields::` entry is a sheet field id: `prop:<name>` for a property.
      if (!spec.field.startsWith("prop:")) continue;
      const key = spec.field.slice("prop:".length).trim();
      const norm = key.toLowerCase();
      if (!key || seen.has(norm)) continue;
      seen.add(norm);
      out.push({ key, tag, type: spec.type });
    }
  }
  return out;
}

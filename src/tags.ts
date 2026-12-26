// The ONE formatter for inserting a tag token (`#name` vs `#[[multi word]]`).
// Bare `#name` is emitted only when lsdoc's tag lexer (lsdoc inline.rs,
// `parse_tag_name`) would consume the whole name and stop at the boundary:
// no whitespace, none of the hard stops (`# , ! ? ' " :`), no `[`/`]`
// (page-ref brackets), and no trailing `.`/`;` (stripped as a trailing
// delimiter run). Anything else — including non-ASCII letters, which are
// valid bare — stays unbracketed, matching what OG users type by hand.
const TAG_HARD_STOP = /[\s#,!?'":[\]]/;
const TAG_TRAILING_DELIM = /[.;]$/;

/** True while a user-entered bare-tag prefix can still become one lsdoc tag.
 * Empty is valid here because a lone `#` opens the tag picker. Trailing `.` and
 * `;` remain possible internal characters until the user finishes the name. */
export function isBareTagPrefix(value: string): boolean {
  return !TAG_HARD_STOP.test(value);
}

export function isBareTagName(pageName: string): boolean {
  return !!pageName && isBareTagPrefix(pageName) && !TAG_TRAILING_DELIM.test(pageName);
}

export function tagRef(pageName: string): string {
  return !isBareTagName(pageName)
    ? `#[[${pageName}]]`
    : `#${pageName}`;
}

/** The page names one `tags` property value spells: a list separated by commas, or by whitespace
 *  where OG accepts it between two `[[..]]`, each entry bare (`A`), bracketed (`[[A B]]`, spaces
 *  kept) or hash-prefixed (`#A`) — the spellings OG's tag editor and a person write. This is the
 *  reader the block projection uses too (crates/tine-core doc.rs `split_tag_property_value`), so a
 *  block tagged `tags:: A` carries the tag exactly as one spelling `#A` in its text does. */
export function tagNamesInPropertyValue(value: string): string[] {
  const out: string[] = [];
  let current = "";
  for (let at = 0; at < value.length; at++) {
    const c = value[at];
    if (c === "[" && value[at + 1] === "[") {
      const end = value.indexOf("]]", at + 2);
      pushTagName(out, end === -1 ? value.slice(at + 2) : value.slice(at + 2, end));
      at = end === -1 ? value.length : end + 1;
      current = "";
      continue;
    }
    if (c === "," || /\s/.test(c)) {
      pushTagName(out, current);
      current = "";
      continue;
    }
    current += c;
  }
  pushTagName(out, current);
  return out;
}

function pushTagName(out: string[], raw: string): void {
  const name = raw.trim().replace(/^#+/, "").trim();
  if (name) out.push(name);
}

/** Whether a `tags` property value is ENTIRELY quoted: OG keeps such a value literal, so it names
 *  no page — and therefore no tag (the kernel's `quoted_linkable_value`). */
export function quotedTagPropertyValue(value: string): boolean {
  const whole = value.trim();
  return whole.length >= 2 && whole.startsWith("\"") && whole.endsWith("\"");
}

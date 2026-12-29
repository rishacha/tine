// Parsing and formatting a `ref` field's value (LifeOS §11, ADR 0082).
//
// A `ref` value holds a **block reference**: `((block-id))`. The id is a stable
// authored identity (a vocabulary node's `id::`), so the display name follows the
// block wherever it moves. This module is PURE — it only recognizes and spells the
// `((…))` token; resolving the id to a display path is the caller's job (the store
// adapter in `./index`), which keeps `src/vocab/refValue.ts` importable from
// presentation code that must not reach back into `src/document` (I-11).

/** The only form OG resolves: `((id))`. A triple-bracket `(((uuid)))` parses in OG
 *  as the id `(uuid` — an invalid reference (GH #589) — so a `(`/`)`/whitespace
 *  character inside the parentheses is deliberately not an id here. */
const BLOCK_REF = /^\(\(([^()\s]+)\)\)$/;

/** The block id a `ref` value names, or null when the value is not a bare
 *  `((block-id))` (an empty value, a `[[page]]`, plain text, …). O(value length). */
export function parseBlockRefValue(raw: string): string | null {
  const match = BLOCK_REF.exec(raw.trim());
  return match ? match[1] : null;
}

/** The value to store for a block reference. Counterpart of {@link parseBlockRefValue}. */
export function formatBlockRefValue(id: string): string {
  return `((${id}))`;
}

/** The only form a page reference takes: `[[Page Name]]`. */
const PAGE_REF = /^\[\[([^\]\n\r]+)\]\]$/;

/** The page a value names when the value is exactly one page link (`[[Fort Kochi]]`), or null.
 *  Like {@link parseBlockRefValue} this is a VALUE parser: it never asks whether the page exists.
 *  That matters because a place IS a page (ADR 0098/0099) — a `location:: [[Fort Kochi]]` names the
 *  page that owns the coordinates — so a surface can label the place, and link to it, from the value
 *  alone, and read the pair from the page when it is in the working set. O(value length). */
export function parsePageRefValue(raw: string | null | undefined): string | null {
  const match = raw ? PAGE_REF.exec(raw.trim()) : null;
  return match ? match[1].trim() || null : null;
}

/** The value to store for a page reference. Counterpart of {@link parsePageRefValue}. */
export function formatPageRefValue(name: string): string {
  return `[[${name}]]`;
}

/** How a `ref` value's id resolved against its configured vocabulary (ADR 0086).
 *
 *  `resolved` → render the path. `missing` → the vocabulary IS loaded and does not
 *  contain the id, so the reference is dangling: render the visible ⚠ state (§11.5).
 *
 *  There is deliberately no `unknown` arm: a resolver returns `null` for "cannot
 *  say" (no vocabulary configured, or its page is not loaded), and the caller then
 *  shows the raw `((id))` — never a false "deleted" accusation. */
export type RefResolution =
  | { kind: "resolved"; path: string }
  | { kind: "missing" };

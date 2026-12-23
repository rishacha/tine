// The vocabulary index (LifeOS §11, ADR 0082): id → node, id → display path, and
// the hierarchical search behind the `ref` picker.
//
// `vocabularyFromPage(pageName)` is the store adapter: it reads the live document
// through the document folder INDEX only (I-11: `node`/`childIds`/`pageRoots`/
// `formatForBlock`), never a `src/document/**` submodule or `doc`. The pure builders
// (`buildVocabIndex`) take the parser's `VocabNode[]`, so they are testable with no
// store at all.
import type { VocabNode } from "./parser";

export type { VocabNode, VocabSourceNode } from "./parser";
export { parseVocabulary, vocabularyLabel } from "./parser";
export { parseBlockRefValue, formatBlockRefValue } from "./refValue";

/** The separator between path segments ("Food › Dining Out › Restaurants"). */
export const PATH_SEPARATOR = "›";

/** Shown for a node with no title text; the picker may localize over this. */
export const UNNAMED_NODE = "(unnamed)";

/** One autocomplete hit: the node and the path to show for it. */
export interface VocabMatch {
  node: VocabNode;
  path: string;
}

export interface VocabIndex {
  /** Root nodes, in document order. */
  readonly roots: readonly VocabNode[];
  /** Every node, in document order (depth-first). */
  nodes(): readonly VocabNode[];
  /** The node with this authored id, or undefined. On a duplicated id the first
   *  node in document order wins (a copy/paste can duplicate an `id::`). */
  get(id: string): VocabNode | undefined;
  /** The node's own label, or null when the id is unknown. */
  label(id: string): string | null;
  /** The node's display path ("Food › Dining Out › Restaurants"), or null when the
   *  id is unknown. This is what a `ref` cell renders. */
  path(id: string): string | null;
  /** Hierarchical autocomplete: nodes whose label or any ancestor matches, best
   *  first (label prefix < label substring < ancestor/path substring; then
   *  shallower, then document order), bounded to `limit`. An empty query returns
   *  the first `limit` nodes in document order. */
  search(query: string, limit?: number): VocabMatch[];
}

export const DEFAULT_SEARCH_LIMIT = 50;

/** The subject a lab `#ReferenceRange` variant selects on (§5.20): the patient's sex
 *  and whole-year age. Either may be unknown; a variant that needs one it cannot see
 *  does not apply (an unknown age never "matches" an age band). */
export interface ReferenceSubject {
  sex?: string | null;
  age?: number | null;
}

/** The bands in effect for a subject, and which variant supplied them. */
export interface ReferenceBands {
  /** The `#Test` node's own properties, overridden by every property the chosen
   *  variant declares. A band NOBODY declares stays absent — never a guessed normal. */
  bands: ReadonlyMap<string, string>;
  /** The `#ReferenceRange` child that applied, or null when only the test's own bands
   *  apply (no variant matched, or none exists). */
  variant: VocabNode | null;
}

/** True when a child node names the variant tag, however it is spelled: inline in the
 *  label (`- Female  #ReferenceRange`) or as a `tags::` property value. */
function namesReferenceRange(node: VocabNode): boolean {
  return [node.label, ...node.properties.map(([, value]) => value)]
    .some((text) => /(^|[\s,])#?referencerange(\b|$)/i.test(text));
}

/** A node's properties as a map; a property declared twice keeps its LAST value. */
function propertyMap(node: VocabNode): Map<string, string> {
  const map = new Map<string, string>();
  for (const [key, value] of node.properties) map.set(key.trim().toLowerCase(), value.trim());
  return map;
}

/** Sex comparison: `F` matches `F`, `female`, and `f`; `M` likewise. An absent or
 *  unrecognised subject sex never matches a declared one. */
function sexMatches(declared: string, subject: ReferenceSubject): boolean {
  const have = (subject.sex ?? "").trim().toLowerCase();
  if (!have) return false;
  const want = declared.trim().toLowerCase();
  return want.length > 0 && (want === have || want[0] === have[0]);
}

/** Whether EVERY selector a variant declares matches the subject. */
function variantMatches(declared: Map<string, string>, subject: ReferenceSubject): boolean {
  const sex = declared.get("sex");
  if (sex !== undefined && !sexMatches(sex, subject)) return false;
  const min = declared.get("age_min");
  const max = declared.get("age_max");
  if (min === undefined && max === undefined) return true;
  // An age band cannot be decided without an age; refusing beats guessing.
  if (typeof subject.age !== "number" || !Number.isFinite(subject.age)) return false;
  if (min !== undefined && subject.age < Number(min)) return false;
  if (max !== undefined && subject.age > Number(max)) return false;
  return true;
}

/** How specific a variant is: more declared selectors win, and an AGE selector beats a
 *  sex-only one (a paediatric range must not be overridden by an adult band). Ties go to
 *  the first variant in document order, the index's convention everywhere else. */
function specificity(declared: Map<string, string>): number {
  const selectors = ["sex", "age_min", "age_max"].filter((key) => declared.has(key)).length;
  const ageBearing = declared.has("age_min") || declared.has("age_max") ? 1 : 0;
  return selectors * 2 + ageBearing;
}

/** The reference bands a `#Test` node yields for a subject (§5.20): the node's own
 *  properties, with the most specific matching `#ReferenceRange` CHILD overriding every
 *  property it declares. A variant declaring no selector is a fallback for everyone, and
 *  the least specific, so a narrower one still wins. When nothing matches, the test's own
 *  bands stand and `variant` is null — a lab result is never given a band its test does
 *  not have. Pure; O(children). */
export function referenceBands(test: VocabNode, subject: ReferenceSubject = {}): ReferenceBands {
  const bands = new Map<string, string>();
  for (const [key, value] of test.properties) bands.set(key.trim(), value.trim());

  let best: VocabNode | null = null;
  let bestScore = -1;
  for (const child of test.children) {
    if (!namesReferenceRange(child)) continue;
    const declared = propertyMap(child);
    if (!variantMatches(declared, subject)) continue;
    const score = specificity(declared);
    if (score > bestScore) {
      bestScore = score;
      best = child;
    }
  }
  if (!best) return { bands, variant: null };

  for (const [key, value] of best.properties) bands.set(key.trim(), value.trim());
  return { bands, variant: best };
}

function flatten(roots: readonly VocabNode[], out: VocabNode[] = []): VocabNode[] {
  for (const node of roots) {
    out.push(node);
    flatten(node.children, out);
  }
  return out;
}

/** The node's full display path, from the root down to the node itself. */
export function displayPath(node: VocabNode): string {
  return [...node.ancestors, node].map((n) => n.label || UNNAMED_NODE).join(` ${PATH_SEPARATOR} `);
}

export function buildVocabIndex(roots: readonly VocabNode[]): VocabIndex {
  const list = flatten(roots);
  const byId = new Map<string, VocabNode>();
  for (const node of list) if (!byId.has(node.id)) byId.set(node.id, node);
  const entry = (node: VocabNode): VocabMatch => ({ node, path: displayPath(node) });

  return {
    roots,
    nodes: () => list,
    get: (id) => byId.get(id),
    label: (id) => byId.get(id)?.label ?? null,
    path: (id) => {
      const found = byId.get(id);
      return found ? displayPath(found) : null;
    },
    search: (query, limit = DEFAULT_SEARCH_LIMIT) => {
      const q = query.trim().toLowerCase();
      const cap = Math.max(0, limit);
      if (!q) return list.slice(0, cap).map(entry);
      const scored: { match: VocabMatch; score: number; order: number }[] = [];
      for (let order = 0; order < list.length; order++) {
        const node = list[order];
        const label = node.label.toLowerCase();
        const path = displayPath(node).toLowerCase();
        const score = label.startsWith(q) ? 0 : label.includes(q) ? 1 : path.includes(q) ? 2 : null;
        if (score === null) continue;
        scored.push({ match: entry(node), score, order });
      }
      scored.sort((a, b) =>
        a.score - b.score ||
        a.match.node.ancestors.length - b.match.node.ancestors.length ||
        a.order - b.order);
      return scored.slice(0, cap).map((s) => s.match);
    },
  };
}

// The live adapters (`vocabularyFromPage`, `loadedVocabulary`, `vocabRefResolver`)
// live in `./live`, so this module stays importable from anything (including
// `src/sheet/config.ts`).

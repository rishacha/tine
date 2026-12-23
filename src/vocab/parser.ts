// The vocabulary tree parser (LifeOS §11, ADR 0082).
//
// A *vocabulary* is a page whose blocks form a hierarchical choice tree, each node
// carrying a stable authored `id::`. Records reference a node with `((block-id))`;
// the node's display path ("Food › Dining Out › Restaurants") is derived from its
// ancestors. This module turns a page's block tree into that node tree.
//
// PURE: it takes plain `VocabSourceNode`s (raw text + children) and returns
// `VocabNode`s — no store, no DOM, no writes. The live-document adapter lives in
// `./index` (`vocabularyFromPage`). Identity comes from the ONE authored-identity
// reader (`existingBlockId`), never a hand-rolled `id::` scan; the label comes from
// the ONE lsdoc parse (`parseBody` + `inlineText`), never a regex.
//
// A block WITHOUT an `id::` is *transparent*: it cannot be referenced, so it is not
// a node — but its descendants are still walked, so a heading or grouping block the
// user never gave an id still nests its children under the nearest ancestor node.
import { existingBlockId } from "../blockIdentity";
import { facetsOf, inlineText, parseBody } from "../render/facets";
import type { Format } from "../types";

/** One block of a page's outline, as the caller has it (raw text + children). */
export interface VocabSourceNode {
  /** The caller's key for the block (its store id). Diagnostics only — the
   *  durable identity is the authored `id::`, read here. */
  key: string;
  raw: string;
  format: Format;
  children: readonly VocabSourceNode[];
}

/** One vocabulary node — a block carrying a stable authored `id::`. */
export interface VocabNode {
  /** The stable authored identity (the `id::` value). This is what a record's
   *  `((block-id))` reference names, across renames and moves (ADR 0043). */
  id: string;
  /** The block's title text (its first line), trimmed. The task marker and
   *  priority are facets, not title text, so they never appear here. */
  label: string;
  /** The block's own properties, in source order (e.g. `tax_pct:: 50`), read from
   *  the one facet parser. `id::` may or may not appear here — use {@link id}. */
  properties: readonly (readonly [string, string])[];
  /** Ancestor nodes, root first, nearest parent last. Empty for a root node. */
  ancestors: readonly VocabNode[];
  /** The node's own children, in document order. */
  children: VocabNode[];
}

/** The title text of a block: the inline text of its first inline-bearing line (a
 *  bullet body, a heading, or a paragraph). Properties are their own block and
 *  never contribute; the marker/priority are header facets and are excluded.
 *  O(one lsdoc parse); "" when the block has no title text. */
export function vocabularyLabel(raw: string, format: Format): string {
  for (const block of parseBody(raw, format)) {
    if (block.kind !== "bullet" && block.kind !== "heading" && block.kind !== "paragraph") continue;
    const text = inlineText(block.inline).trim();
    if (text) return text;
  }
  return "";
}

/** Walk a page's outline into its vocabulary node tree, in document order.
 *  Blocks without an authored `id::` are transparent (skipped, children kept). */
export function parseVocabulary(roots: readonly VocabSourceNode[]): VocabNode[] {
  const out: VocabNode[] = [];
  const visit = (source: VocabSourceNode, chain: VocabNode[]): void => {
    const id = existingBlockId(source.raw, source.format);
    let next = chain;
    if (id) {
      const node: VocabNode = {
        id,
        label: vocabularyLabel(source.raw, source.format),
        properties: facetsOf(source.raw, source.format).properties,
        ancestors: chain,
        children: [],
      };
      (chain.length ? chain[chain.length - 1].children : out).push(node);
      next = [...chain, node];
    }
    for (const child of source.children) visit(child, next);
  };
  for (const root of roots) visit(root, []);
  return out;
}

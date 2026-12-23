// The live-document adapter for the vocabulary (LifeOS §11, ADR 0082).
//
// Kept OUT of `./index` on purpose: this imports `../document`, and the I-11 guard
// (src/document/boundary.guard.test.ts) fails if the document module joins an import
// cycle — `src/document/model.ts` imports `src/sheet/config.ts`, so any module on that
// path must not import `../document` back. `./index` stays pure; only this file (and
// components, which may import `../document`) reads the store.
import { childIds, formatForBlock, node, pageByName, pageRoots } from "../document";
import { buildVocabIndex, type VocabIndex } from "./index";
import { parseVocabulary, type VocabSourceNode } from "./parser";
import { type RefResolution } from "./refValue";

export type { VocabIndex };

/** Read a page's live block tree into source nodes (store ids → raw + format). */
function collectSources(ids: readonly string[]): VocabSourceNode[] {
  const out: VocabSourceNode[] = [];
  for (const id of ids) {
    const block = node(id);
    if (!block) continue;
    out.push({ key: id, raw: block.raw, format: formatForBlock(id), children: collectSources(childIds(id)) });
  }
  return out;
}

/** The vocabulary index for a page, read from the live document. Call inside a
 *  tracking scope (or a `createMemo`) to rebuild when the page changes. */
export function vocabularyFromPage(pageName: string): VocabIndex {
  return buildVocabIndex(parseVocabulary(collectSources(pageRoots(pageName))));
}

// NOTE: a `documentPathOf(id)` helper that resolved a ref by walking
// `node(id).parent` was removed here. It was WRONG on a real graph: the store is not
// keyed by the authored id (`DocBlock.uuid` in crates/tine-core/src/doc.rs is the
// runtime/sibling-index identity), so it silently failed off the mock backend. Use
// the vocabulary index (`vocabRefResolver`), which is keyed by the AUTHORED id, for
// anything a `ref` cell shows.

/** The vocabulary index for a configured page, or null when no vocabulary is
 *  configured or its page is not loaded (ADR 0086).
 *
 *  Null is the "cannot say" answer: the caller must then show the raw `((id))`, never
 *  the ⚠ missing state — an unloaded vocabulary page would otherwise make every
 *  reference look deleted. */
export function loadedVocabulary(vocabularyPage: string | null): VocabIndex | null {
  if (!vocabularyPage || !pageByName(vocabularyPage)) return null;
  return vocabularyFromPage(vocabularyPage);
}

/** A `ref`-cell resolver for a configured vocabulary, or null when it cannot answer.
 *  Build it once per render (SheetTable holds it in a memo) so the index is not
 *  rebuilt for every cell. */
export function vocabRefResolver(vocabularyPage: string | null): ((id: string) => RefResolution | null) | null {
  const index = loadedVocabulary(vocabularyPage);
  if (!index) return null;
  return (id) => {
    const path = index.path(id);
    return path ? { kind: "resolved", path } : { kind: "missing" };
  };
}

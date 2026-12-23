// The `ref` picker's option model (LifeOS §11.4, ADR 0082/0086).
//
// PURE: turns a vocabulary index and a query string into the rows the picker draws.
// Kept out of `Picker.tsx` so the ranking/limiting is testable without a DOM (the
// ranking itself lives in `./index`'s `search`, which this simply projects).
import type { VocabIndex } from "./index";

/** One row of the picker: the id to write, the node's label, and its path. */
export interface RefPickerOption {
  id: string;
  label: string;
  /** The full display path ("Food › Dining Out › Restaurants"), for disambiguation. */
  path: string;
}

export const REF_PICKER_LIMIT = 50;

/** The rows for `query`, best match first, capped at `limit`. An empty query lists
 *  the vocabulary from the top, so the picker is browsable as well as searchable. */
export function refPickerOptions(index: VocabIndex, query: string, limit = REF_PICKER_LIMIT): RefPickerOption[] {
  return index.search(query, limit).map((match) => ({ id: match.node.id, label: match.node.label, path: match.path }));
}

/** The next active row index for an arrow key, wrapping. Returns 0 for an empty
 *  list so a caller never indexes out of range. */
export function stepOption(current: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  return (current + delta + length * 2) % length;
}

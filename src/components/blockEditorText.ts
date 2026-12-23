// The block's editor *buffer text*: what the block would show in its text editor, with
// the keys the buffer hides (`BUILTIN_HIDE`) taken out. One derivation, used by the
// bullet's heading line-box rule. It is a plain function of `(raw, format)` so it can
// be reasoned about (and reused) without a block instance — Block.tsx is an oversized
// production file the size ratchet forbids growing.
import { BUILTIN_HIDE, splitProps } from "../editor/properties";
import type { Format } from "../render/ast";

/** True when the block's editor value is a single line (a heading bullet matches the
 *  taller line box; a multi-line body does not). */
export function editorIsUniline(raw: string, format: Format): boolean {
  return !splitProps(raw, BUILTIN_HIDE, format).visible.includes("\n");
}

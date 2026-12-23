// The block's property chrome — the trigger on the block's own line and the panel it
// opens (ADR 0087, LifeOS §2.1). It is its own module for two reasons: "when is the
// property editor available, and what closes it" is one responsibility that does not
// belong in a block's render path, and Block.tsx is an oversized production file the
// size ratchet forbids growing (one feature, one file, a few lines of seam).
//
// The state lives here, not in the block: the panel opens by itself while the block is
// edited and a click on the trigger overrides that either way; the trigger is revealed
// by hovering the block's line, so a block's rendered text carries no editor chrome at
// rest (SheetGrid/QueryMacroSource assert exactly that).
import { Show, createEffect, createSignal, type JSX } from "solid-js";
import { t } from "../i18n";
import { BlockProperties } from "./BlockProperties";

export interface BlockPropertiesChrome {
  /** The trigger, for the block's right-float zone. Renders nothing at rest. */
  trigger: () => JSX.Element;
  /** The panel itself. Renders nothing while it is closed. */
  panel: () => JSX.Element;
  /** True while the panel is open: the editor's buffer hides its `tine.*` keys then. */
  open: () => boolean;
  /** The block's line was entered: the trigger appears. */
  enter: () => void;
  /** The block's line was left: the trigger hides again (the open panel stays). */
  leave: () => void;
}

export function blockPropertiesChrome(
  id: string,
  opts: {
    /** This block is the one being edited. */
    editing: () => boolean;
    /** The block carries properties the panel would show. */
    hasProperties: () => boolean;
    /** The block's own cached facets (Block's `blockFacets`): the panel derives its rows
     *  and tags from them, so it adds no parse of its own and can render before the wasm
     *  parser is ready. */
    facets: () => import("../render/facets").Facets;
    /** The page cannot be written: no property chrome at all. */
    readOnly: () => boolean;
  },
): BlockPropertiesChrome {
  const [hovered, setHovered] = createSignal(false);
  // `null` follows the block's own edit state; a click on the trigger pins it.
  const [choice, setChoice] = createSignal<boolean | null>(null);
  const open = () => choice() ?? opts.editing();
  /** EVERY writable block can carry properties — the panel's add row is how the first
   *  one is created — so the editor is available on all of them. Its trigger appears at
   *  rest only where there is something to open; everywhere else the panel arrives with
   *  the block's own edit session, which keeps the outline free of chrome. */
  const available = () => !opts.readOnly();
  const showTrigger = () => available() && (opts.hasProperties() || open()) && (open() || hovered());
  // Once editing has opened the panel, PIN it. Using the panel moves focus out of the
  // text editor, so a panel that followed `editing()` live unmounted under the pointer
  // — the click on its own control never landed, and it looked like a dropdown that
  // closed on touch. Interacting with the panel keeps the block's edit session; ✕ or
  // the trigger is what closes it.
  createEffect(() => {
    if (opts.editing() && choice() === null) setChoice(true);
  });
  return {
    trigger: () => (
      <Show when={showTrigger()}>
        <button
          type="button"
          class="block-properties-toggle"
          aria-expanded={open()}
          onClick={() => setChoice(!open())}
        >{t("block-properties-title")}</button>
      </Show>
    ),
    panel: () => (
      <Show when={available()}>
        <Show when={open()}>
          <BlockProperties id={id} facets={opts.facets} onClose={() => setChoice(false)} />
        </Show>
      </Show>
    ),
    open,
    enter: () => setHovered(true),
    leave: () => setHovered(false),
  };
}

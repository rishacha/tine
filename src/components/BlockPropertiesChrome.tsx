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
import { Show, createSignal, type JSX } from "solid-js";
import { t } from "../i18n";
import { BlockProperties } from "./BlockProperties";

export interface BlockPropertiesChrome {
  /** The trigger, for the block's right-float zone. Renders nothing at rest. */
  trigger: () => JSX.Element;
  /** The panel itself. Renders nothing while it is closed. */
  panel: () => JSX.Element;
  /** True while the panel is open. The panel opens only when it is asked for (a click on
   *  the trigger), never because a block was created or entered. */
  open: () => boolean;
  /** True while this zone owns the block's property list, so the editor's buffer hides the
   *  whole of it: while the panel is open, and while the block is edited at all. */
  managesProperties: () => boolean;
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
  /** The panel is OPEN only when it was asked for: creating or editing a block never opens it
   *  by itself. `null` means the reader has not said yet, which is closed. */
  const [choice, setChoice] = createSignal<boolean | null>(null);
  const open = () => choice() === true;
  /** Whether the EDITOR hands the whole property list to this zone: true while the panel is
   *  showing it, and while the block is being edited at all. That is a fact about the buffer —
   *  a block that owns its view config must not dump its `tine.fields::` schema back as text —
   *  and not about what is on screen, so it does not make the panel appear. */
  const managesProperties = () => choice() === true || opts.editing();
  /** EVERY writable block can carry properties — the panel's add row is how the first
   *  one is created — so the editor is available on all of them, and its trigger appears
   *  on the block's line as soon as the line is hovered (or the panel is open). Nothing
   *  about the block's metadata is printed as text while the trigger is hidden. */
  const available = () => !opts.readOnly();
  const showTrigger = () => available() && (open() || hovered());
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
    managesProperties,
    enter: () => setHovered(true),
    leave: () => setHovered(false),
  };
}

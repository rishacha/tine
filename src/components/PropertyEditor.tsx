// The property editor for one row of a block's OWN properties (§ the row that
// shows `tine.view:: table`). It replaces "edit the raw text" with two controls:
// a key field that suggests the properties this app reads and writes, and a value
// control chosen by the key — `tine.view` is a DROPDOWN of the view kinds, not
// free text, so a view can be switched without knowing the vocabulary.
//
// It is a transient layer (no command, no menu, no chrome at rest) and it writes
// through the same guarded store calls the slash commands use: `setBlockProperty`
// in one undo unit, with the board axis defaulted the way `/Board` does.
import { msg, t } from "../i18n";
import { For, Show, createEffect, createMemo, createSignal, onCleanup, type JSX } from "solid-js";
import { FloatingPortal } from "./FloatingPortal";
import { registerTransientLayer } from "../transientLayers";
import { isHTMLElementNode, useOwnerWindow } from "../windowRealm";
import { pushToast } from "../toasts";
import { blockPageReadOnly, blockProperty, node as docNode, setBlockProperty, withUndoUnit } from "../document";
import { SHEET_VIEWS, type SheetView } from "../sheet/config";
import "./propertyEditor.css";

/** The properties this app reads or writes (src/sheet/config.ts, the vocabulary
 *  ADR 0086, the query directives) offered as key suggestions, in a stable order.
 *  Exported for the block property panel, which offers the same list. */
export const TINE_PROPERTY_KEYS: readonly string[] = [
  "tine.view", "tine.group-by", "tine.fields", "tine.vocabulary", "tine.filter",
  "tine.sort", "tine.sample", "tine.header", "tine.col-widths", "tine.col-aggregates",
  "tine.fit",
];

export function viewLabel(view: string): string {
  if (view === "table") return t("property-view-table");
  if (view === "grid") return t("property-view-grid");
  if (view === "map") return t("property-view-map");
  return t("property-view-board");
}

export function PropertyEditor(props: {
  /** The block whose property this edits. */
  id: string;
  /** The row's current key and value. */
  propertyKey: string;
  value: string;
  /** Which control takes focus first. Either way both stay editable. */
  mode: "key" | "value";
  /** The block's other keys, so the suggestions include what is already there. */
  knownKeys: readonly string[];
  x: number;
  y: number;
  onClose: () => void;
}): JSX.Element {
  let root: HTMLDivElement | undefined;
  const owner = useOwnerWindow();
  const opener = isHTMLElementNode(owner.document.activeElement) ? owner.document.activeElement : null;
  const [key, setKey] = createSignal(props.propertyKey);
  const [value, setValue] = createSignal(props.value);
  const [active, setActive] = createSignal(0);

  createEffect(() => {
    const unregister = registerTransientLayer({
      id: "property-editor",
      root: () => root ?? null,
      trigger: () => opener,
      dismiss: () => { props.onClose(); return true; },
    });
    onCleanup(unregister);
  });

  const writable = () => !!docNode(props.id) && !blockPageReadOnly(props.id);
  const isViewKey = () => key().trim().toLowerCase() === "tine.view";
  const suggestions = createMemo(() => {
    const needle = key().trim().toLowerCase();
    return [...new Set([...TINE_PROPERTY_KEYS, ...props.knownKeys])]
      .filter((name) => name.toLowerCase() !== needle)
      .filter((name) => needle === "" || name.toLowerCase().includes(needle))
      .slice(0, 8);
  });
  const shown = () => (props.mode === "key" ? suggestions() : []);
  const activeIndex = () => (shown().length === 0 ? -1 : Math.min(active(), shown().length - 1));

  const failed = () => pushToast(msg("property-editor-could-not-save"), "error");
  /** `tine.view` is a choice: the dropdown IS the editor for it. */
  const setView = (view: SheetView): void => {
    const node = docNode(props.id);
    if (!node || !writable()) { failed(); return; }
    withUndoUnit(`sheet:view:${view}`, [node.page], () => {
      setBlockProperty(props.id, "tine.view", view);
      // A board needs an axis; `/Board` defaults it the same way.
      if (view === "board" && !blockProperty(props.id, "tine.group-by")) setBlockProperty(props.id, "tine.group-by", "state");
    });
    props.onClose();
  };
  const commit = (nextKey: string): void => {
    const name = nextKey.trim();
    if (!name) return;
    if (!writable()) { failed(); return; }
    setBlockProperty(props.id, name, value());
    // A changed key is a rename: the old property must not linger beside the new.
    if (name !== props.propertyKey) setBlockProperty(props.id, props.propertyKey, null);
    props.onClose();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); props.onClose(); return; }
    if (e.key === "Enter") {
      e.preventDefault();
      const row = props.mode === "key" ? shown()[activeIndex()] : undefined;
      commit(row ?? key());
      return;
    }
    if (props.mode !== "key" || shown().length === 0) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive(Math.min(activeIndex() + 1, shown().length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(Math.max(activeIndex() - 1, 0)); }
  };
  const position = () => ({
    left: `${Math.max(8, Math.min(props.x, owner.innerWidth - 320))}px`,
    top: `${Math.max(8, Math.min(props.y, owner.innerHeight - 280))}px`,
  });
  return (
    <FloatingPortal>
      <div class="property-editor" ref={root} style={position()} role="dialog" aria-label={t("property-editor-key")} onMouseDown={(e) => e.stopPropagation()}>
        <label class="property-editor-field">
          <span class="property-editor-label">{t("property-editor-key")}</span>
          <input
            class="property-editor-input property-editor-key-input"
            ref={(el) => props.mode === "key" && queueMicrotask(() => el.isConnected && el.focus())}
            value={key()}
            aria-label={t("property-editor-key")}
            onInput={(e) => { setKey(e.currentTarget.value); setActive(0); }}
            onKeyDown={onKeyDown}
          />
        </label>
        <Show when={shown().length > 0}>
          <ul class="property-editor-suggestions" role="listbox" aria-label={t("property-editor-key")}>
            <For each={shown()}>
              {(name, i) => (
                <li
                  role="option"
                  aria-selected={i() === activeIndex()}
                  class="property-editor-suggestion"
                  classList={{ active: i() === activeIndex() }}
                  onMouseEnter={() => setActive(i())}
                  onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); setKey(name); }}
                >{name}</li>
              )}
            </For>
          </ul>
        </Show>
        <Show
          when={isViewKey()}
          fallback={
            <label class="property-editor-field">
              <span class="property-editor-label">{t("property-editor-value")}</span>
              <input
                class="property-editor-input property-editor-value-input"
                ref={(el) => props.mode === "value" && queueMicrotask(() => el.isConnected && el.focus())}
                value={value()}
                aria-label={t("property-editor-value")}
                onInput={(e) => setValue(e.currentTarget.value)}
                onKeyDown={onKeyDown}
              />
            </label>
          }
        >
          <div class="property-editor-views" role="listbox" aria-label={t("property-editor-choose-view")}>
            <For each={SHEET_VIEWS}>
              {(view) => (
                <button
                  type="button"
                  role="option"
                  aria-selected={view === props.value.trim().toLowerCase()}
                  class="property-editor-view"
                  classList={{ active: view === props.value.trim().toLowerCase() }}
                  onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); setView(view); }}
                >{viewLabel(view)}</button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </FloatingPortal>
  );
}

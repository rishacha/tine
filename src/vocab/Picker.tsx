import { t } from "../i18n";
import { For, Show, createEffect, createMemo, createSignal, onCleanup, type JSX } from "solid-js";
import { FloatingPortal } from "../components/FloatingPortal";
import { registerTransientLayer } from "../transientLayers";
import { isHTMLElementNode, useOwnerWindow } from "../windowRealm";
import type { VocabIndex } from "./index";
import { refPickerOptions, stepOption } from "./pickerModel";
import "./picker.css";

/** A `ref` cell's hierarchical autocomplete (LifeOS §11.4, ADR 0082/0086).
 *
 *  It never writes to the graph: the caller supplies `onPick`, which writes the chosen
 *  id as `((block-id))` through the one guarded field write. Search matches at any
 *  level and each row shows its ancestor path, so two "Restaurants" under different
 *  parents are distinguishable. Positions itself at (x, y) in the owner window and
 *  clamps to stay on screen. */
export function RefPicker(props: {
  index: VocabIndex;
  x: number;
  y: number;
  /** The id the cell already holds; its row is marked on open. */
  current?: string | null;
  /** When the cell's reference is dangling, offer to fix every OTHER row that holds
   *  the same missing reference in one action (§11.5). The caller applies it. */
  reassign?: { count: number; onPick: (id: string) => void };
  onPick: (id: string) => void;
  onClose: () => void;
}): JSX.Element {
  let root: HTMLDivElement | undefined;
  const owner = useOwnerWindow();
  const opener = isHTMLElementNode(owner.document.activeElement) ? owner.document.activeElement : null;
  const [query, setQuery] = createSignal("");
  const [active, setActive] = createSignal(0);
  const [also, setAlso] = createSignal(false);
  const options = createMemo(() => refPickerOptions(props.index, query()));
  // Keep the cursor in range while the query narrows the list.
  const activeIndex = () => (options().length === 0 ? -1 : Math.min(active(), options().length - 1));
  const optionId = (i: number) => `vocab-picker-opt-${i}`;

  createEffect(() => {
    const unregister = registerTransientLayer({
      id: "vocab-ref-picker",
      root: () => root ?? null,
      trigger: () => opener,
      dismiss: () => { props.onClose(); return true; },
    });
    onCleanup(unregister);
  });

  const pick = (id: string) => {
    props.onClose();
    // The bulk choice is explicitly opt-in: an ordinary pick fixes only this cell.
    const bulk = also() ? props.reassign : undefined;
    (bulk ? bulk.onPick : props.onPick)(id);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive(stepOption(activeIndex(), 1, options().length)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(stepOption(activeIndex() < 0 ? 0 : activeIndex(), -1, options().length)); }
    else if (e.key === "Enter") { const row = options()[activeIndex()]; if (row) { e.preventDefault(); pick(row.id); } }
    else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); props.onClose(); }
  };
  const position = () => ({
    left: `${Math.max(8, Math.min(props.x, owner.innerWidth - 296))}px`,
    top: `${Math.max(8, Math.min(props.y, owner.innerHeight - 260))}px`,
  });

  return (
    <FloatingPortal>
      <div class="vocab-picker" ref={root} style={position()} onMouseDown={(e) => e.stopPropagation()}>
        <input
          class="vocab-picker-input"
          ref={(el) => queueMicrotask(() => el.isConnected && el.focus())}
          role="combobox"
          aria-expanded="true"
          aria-controls="vocab-picker-list"
          aria-activedescendant={activeIndex() >= 0 ? optionId(activeIndex()) : undefined}
          aria-label={t("sheet-ref-picker-label")}
          placeholder={t("sheet-ref-picker-search")}
          value={query()}
          onInput={(e) => { setQuery(e.currentTarget.value); setActive(0); }}
          onKeyDown={onKeyDown}
        />
        <Show when={options().length > 0} fallback={<div class="vocab-picker-empty">{t("sheet-ref-picker-empty")}</div>}>
          <ul class="vocab-picker-list" id="vocab-picker-list" role="listbox" aria-label={t("sheet-ref-picker-label")}>
            <For each={options()}>
              {(option, i) => (
                <li
                  id={optionId(i())}
                  role="option"
                  aria-selected={i() === activeIndex()}
                  class="vocab-picker-row"
                  classList={{ active: i() === activeIndex(), current: !!props.current && option.id === props.current }}
                  onMouseEnter={() => setActive(i())}
                  onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); pick(option.id); }}
                >
                  <span class="vocab-picker-label">{option.label}</span>
                  <small class="vocab-picker-path">{option.path}</small>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <Show when={props.reassign && props.reassign.count > 0 ? props.reassign : undefined}>
          {(reassign) => (
            <label class="vocab-picker-bulk">
              <input
                type="checkbox"
                checked={also()}
                onChange={(e) => setAlso(e.currentTarget.checked)}
                onMouseDown={(e) => e.stopPropagation()}
              />
              {t("sheet-ref-picker-reassign", { count: String(reassign().count) })}
            </label>
          )}
        </Show>
      </div>
    </FloatingPortal>
  );
}

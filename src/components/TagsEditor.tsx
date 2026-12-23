// The tag sub-editor for a block (ADR 0087, LifeOS §11): the same chips the row
// *displays* are the rows you edit, each in its own colour (read from the tag's
// page), and the input suggests the graph's TAGS — never every page, which is what
// made a tag look like an ordinary page. A tag is one keystroke or one click away
// and the box stays open to keep adding. It is a transient layer, never a command
// or a menu item, so it adds no chrome at rest.
//
// Writes go through the ONE guarded tag write (`writeTagDelta`: the read-only
// page gate, the one undo unit, the shared raw rewrite). Nothing here touches raw
// text itself, and a refused write is shown, never swallowed (I-9's intent).
import { msg, t } from "../i18n";
import { For, Show, createEffect, createMemo, createSignal, onCleanup, type JSX } from "solid-js";
import { FloatingPortal } from "./FloatingPortal";
import { registerTransientLayer } from "../transientLayers";
import { isHTMLElementNode, useOwnerWindow } from "../windowRealm";
import { pushToast } from "../toasts";
import { refreshTagIndex, tagNames } from "../tagIndex";
import { tagColorStyle } from "../tagColors";
import { blockProperty, node as docNode, setBlockProperty } from "../document";
import { writeTagDelta } from "../sheet/fields";
import "./tagsEditor.css";

/** Strip the display `#`, so `#fruit` and `fruit` are the same tag. */
function bareTag(tag: string): string {
  return tag.trim().replace(/^#+/, "");
}

export function TagsEditor(props: {
  /** The block whose tags this edits. */
  id: string;
  /** Anchor in the owner window (the cell or property row that opened it). */
  x: number;
  y: number;
  /** The tags the block carries now, in file order. An accessor, so the chips
   *  follow the document as tags are added and removed. */
  tags: () => readonly string[];
  /** Called after every successful write, so the caller can re-read. */
  onChanged?: () => void;
  onClose: () => void;
}): JSX.Element {
  let root: HTMLDivElement | undefined;
  const owner = useOwnerWindow();
  const opener = isHTMLElementNode(owner.document.activeElement) ? owner.document.activeElement : null;
  const [query, setQuery] = createSignal("");
  const [active, setActive] = createSignal(0);

  createEffect(() => {
    const unregister = registerTransientLayer({
      id: "tags-editor",
      root: () => root ?? null,
      trigger: () => opener,
      dismiss: () => { props.onClose(); return true; },
    });
    onCleanup(unregister);
    // One ask of the query engine per open: which pages does the graph use as tags
    // (ADR 0087). The list fills in reactively; an editor that is never opened
    // costs nothing.
    refreshTagIndex();
  });

  const current = createMemo(() => props.tags().map(bareTag).filter(Boolean));
  const taken = createMemo(() => new Set(current().map((tag) => tag.toLowerCase())));
  // Suggestions are the graph's TAGS (ADR 0087): the pages the graph uses as tags,
  // the inline tags this session has loaded, and the ones on the page being edited.
  // Already-applied tags drop out, so the list is always something you can actually
  // add; a brand-new tag needs no page first (Enter types it).
  const options = createMemo(() => {
    const needle = bareTag(query()).toLowerCase();
    return tagNames(docNode(props.id)?.page)
      .filter((name) => !taken().has(name.toLowerCase()))
      .filter((name) => needle === "" || name.toLowerCase().includes(needle))
      .slice(0, 50);
  });
  const shown = () => options().slice(0, 8);
  const activeIndex = () => (shown().length === 0 ? -1 : Math.min(active(), shown().length - 1));

  const write = (delta: { add?: string; remove?: string }): void => {
    if (writeTagDelta(props.id, delta)) props.onChanged?.();
    else pushToast(msg("tags-editor-could-not-save"), "error");
  };
  // A tag lives in one of two places: inline in the text (`Note #fruit` — what
  // `writeTagDelta` writes, and what the outline shows) or in the block's `tags::`
  // property. The shared delta cannot reach a property tag (probed: it returns
  // false, because it only rewrites inline refs), so a removal routes to the
  // property write instead. Both are guarded store paths; `setBlockProperty`
  // reports its own refusal.
  const propertyTags = createMemo(() =>
    (blockProperty(props.id, "tags") ?? "").split(",").map(bareTag).filter(Boolean));
  const remove = (tag: string) => {
    const held = propertyTags().find((each) => each.toLowerCase() === tag.toLowerCase());
    if (!held) { write({ remove: tag }); return; }
    const remaining = propertyTags().filter((each) => each.toLowerCase() !== tag.toLowerCase());
    setBlockProperty(props.id, "tags", remaining.join(", ") || null);
    props.onChanged?.();
  };
  const add = (name: string) => {
    const tag = bareTag(name);
    if (!tag || taken().has(tag.toLowerCase())) { setQuery(""); return; }
    write({ add: tag });
    setQuery("");
    setActive(0);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive(Math.min(activeIndex() + 1, shown().length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(Math.max(activeIndex() - 1, 0)); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const row = shown()[activeIndex()];
      // With nothing highlighted (or nothing left to suggest) the typed word is
      // itself the tag: a brand-new tag must never require a page first.
      add(row ?? query());
    } else if (e.key === "Backspace" && query() === "") {
      const last = current()[current().length - 1];
      if (last) { e.preventDefault(); remove(last); }
    } else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); props.onClose(); }
  };
  const position = () => ({
    left: `${Math.max(8, Math.min(props.x, owner.innerWidth - 320))}px`,
    top: `${Math.max(8, Math.min(props.y, owner.innerHeight - 300))}px`,
  });
  return (
    <FloatingPortal>
      <div class="tags-editor" ref={root} style={position()} role="dialog" aria-label={t("tags-editor-label")} onMouseDown={(e) => e.stopPropagation()}>
        <div class="tags-editor-chips">
          <Show when={current().length > 0} fallback={<span class="tags-editor-none">{t("tags-editor-none")}</span>}>
            <For each={current()}>
              {(tag) => (
                <span class="tags-editor-chip" style={tagColorStyle(tag)}>
                  <span class="tags-editor-chip-text">{tag}</span>
                  <button
                    type="button"
                    class="tags-editor-chip-remove"
                    aria-label={t("tags-editor-remove", { tag })}
                    onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); remove(tag); }}
                  >×</button>
                </span>
              )}
            </For>
          </Show>
        </div>
        <input
          class="tags-editor-input"
          ref={(el) => queueMicrotask(() => el.isConnected && el.focus())}
          role="combobox"
          aria-expanded={shown().length > 0}
          aria-controls="tags-editor-list"
          aria-activedescendant={activeIndex() >= 0 ? `tags-editor-opt-${activeIndex()}` : undefined}
          aria-label={t("tags-editor-label")}
          placeholder={t("tags-editor-search")}
          value={query()}
          onInput={(e) => { setQuery(e.currentTarget.value); setActive(0); }}
          onKeyDown={onKeyDown}
        />
        <Show when={shown().length > 0}>
          <ul class="tags-editor-list" id="tags-editor-list" role="listbox" aria-label={t("tags-editor-label")}>
            <For each={shown()}>
              {(name, i) => (
                <li
                  id={`tags-editor-opt-${i()}`}
                  role="option"
                  aria-selected={i() === activeIndex()}
                  class="tags-editor-row"
                  classList={{ active: i() === activeIndex() }}
                  onMouseEnter={() => setActive(i())}
                  onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); add(name); }}
                ><span style={tagColorStyle(name)}>{name}</span></li>
              )}
            </For>
          </ul>
        </Show>
      </div>
    </FloatingPortal>
  );
}

// The tag sub-editor for a block (ADR 0087, LifeOS §11): the same chips the row
// *displays* are the rows you edit, each in its own colour (read from the tag's
// page), and the input suggests the graph's TAGS — never every page, which is what
// made a tag look like an ordinary page. A tag is one keystroke or one click away
// and the box stays open to keep adding. It is a transient layer, never a command
// or a menu item, so it adds no chrome at rest.
//
// It is the SAME tag control the inline editor's `#` dropdown is, not a dumber one:
// suggestions come from the one tag index, a name the graph does not use yet is offered
// as a Create row with the editor's own wording, Enter AND Tab take the highlighted row,
// Escape and a press outside leave. And a tag it accepts lands in the block's OWN `tags::`
// property — never as `#tag` in the person's prose. That is the panel's own principle: every
// other row here writes a property, so the tags row writes one too, and the block's sentence
// stays the sentence the person wrote. NO app gesture places `#tag` in text at all (ADR 0095):
// typing `#` in the block APPLIES a tag to the block through this same property write.
// Removal still handles both spellings: a `tags::` value is dropped from the property, an
// inline `#tag` is cut from the text (the caller's guarded tag write) — so the × removes a tag
// however the block came by it. Adding also gives the block the fields the tag declares
// (tagFields.ts, ADR 0093).
//
// Every write goes through a guarded store path — `writeTagPropertyDelta` for the property,
// `writeTagDelta` for an inline cut — inside the one undo unit `addTagWithFields`/
// `removeTagWithFields` open, and a refused write is shown, never swallowed (I-9's intent).
import { msg, t } from "../i18n";
import { For, Show, createEffect, createMemo, createSignal, onCleanup, type JSX } from "solid-js";
import { FloatingPortal } from "./FloatingPortal";
import { dismissOnOutsidePointer, registerTransientLayer } from "../transientLayers";
import { isHTMLElementNode, useOwnerWindow } from "../windowRealm";
import { pushToast } from "../toasts";
import { refreshTagIndex, tagNames } from "../tagIndex";
import { tagColorStyle } from "../tagColors";
import { node as docNode } from "../document";
import { removeTagAnywhere, writeTagPropertyDelta } from "../sheet/fields";
import { addTagWithFields, removeTagWithFields } from "../tagFields";
import "./tagsEditor.css";

/** Strip the display `#`, so `#fruit` and `fruit` are the same tag. */
function bareTag(tag: string): string {
  return tag.trim().replace(/^#+/, "");
}

/** The control that opened the editor, for "is this press inside?" purposes: the element
 *  that had focus when it mounted.
 *
 *  `<body>`/`<html>` are NOT that control. An unfocused document reports `<body>` as its
 *  active element, and `<body>` contains every other element — counting it as the opener
 *  makes every press anywhere "inside", so the editor never closes on an outside press.
 *  That is exactly the report this fixes: clicking away left it open. */
function openerElement(doc: Document): HTMLElement | null {
  const active = doc.activeElement;
  if (!isHTMLElementNode(active)) return null;
  return active === doc.body || active === doc.documentElement ? null : active;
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
  const opener = openerElement(owner.document);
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
  // "The user pressed somewhere else" has ONE owner for the whole app (transientLayers.ts,
  // GH #472), and the inline popup follows it too: a press outside this editor leaves it.
  // The opener counts as inside, so a press on the control that opened it reaches that
  // control instead of closing and immediately reopening in the same gesture.
  dismissOnOutsidePointer({
    open: () => true, // mounted only while open: the caller renders it inside a <Show>
    inside: () => [root, opener],
    dismiss: () => props.onClose(),
  });

  const current = createMemo(() => props.tags().map(bareTag).filter(Boolean));
  const taken = createMemo(() => new Set(current().map((tag) => tag.toLowerCase())));
  // Suggestions are the graph's TAGS (ADR 0087), from the ONE tag index: the pages the graph
  // uses as tags, the tags of the pages this session holds (and of the page being edited), and
  // the pages that declare themselves tags. Already-applied tags drop out of the list, so every
  // row is something you can actually add; a brand-new tag needs no page first (Enter makes it).
  /** The graph's tags, live: the ONE read both the suggestion list and the Create row come from
   *  (the block's own page included, so a tag used on the page being edited is suggested). */
  const indexNames = createMemo(() => tagNames(docNode(props.id)?.page));
  const options = createMemo(() => {
    const needle = bareTag(query()).toLowerCase();
    return indexNames()
      .filter((name) => !taken().has(name.toLowerCase()))
      .filter((name) => needle === "" || name.toLowerCase().includes(needle))
      .slice(0, 50);
  });
  const shown = () => options().slice(0, 8);
  /** The name the person has typed, which becomes a tag if nothing better is offered. */
  const typed = () => bareTag(query());
  /** The INLINE dropdown's own Create row: a name this graph does not use as a tag yet is
   *  offered as the thing Enter and Tab would make, instead of a bare keystroke quietly
   *  becoming data. It is part of the list, so the arrow keys reach it like any suggestion.
   *  A name the index KNOWS, or one the block ALREADY carries, is not "created" — the chip above
   *  is that tag, and offering to make it was the report this answers ("it asks me to create an
   *  already existing #test tag"). Asked of the whole index, never of the (capped) visible list. */
  const known = createMemo(() => new Set(indexNames().map((name) => name.toLowerCase())));
  const creates = () => typed() !== "" && !taken().has(typed().toLowerCase()) && !known().has(typed().toLowerCase());
  const rowCount = () => shown().length + (creates() ? 1 : 0);
  const activeIndex = () => (rowCount() === 0 ? -1 : Math.min(active(), rowCount() - 1));
  /** The row the arrow keys are on: a suggestion, or the Create row at the end. */
  const activeName = () => (creates() && activeIndex() === shown().length ? typed() : shown()[activeIndex()]);
  const activeRowId = () => {
    const i = activeIndex();
    if (i < 0) return undefined;
    return creates() && i === shown().length ? "tags-editor-create" : `tags-editor-opt-${i}`;
  };
  /** Take what the keystroke accepted, or null when there is nothing to take. */
  const accept = (): boolean => {
    const row = activeName();
    if (!row && !typed()) return false;
    add(row ?? typed());
    return true;
  };

  /** Add `tag` to the block: its own `tags::` through the ONE property writer, plus the fields
   *  the tag declares (ADR 0093, `tagFields.ts`), inside that module's one undo unit. A refused
   *  write is shown, never swallowed (I-9's intent). */
  const write = (tag: string): void => {
    if (addTagWithFields(props.id, tag, () => writeTagPropertyDelta(props.id, { add: tag }))) props.onChanged?.();
    else pushToast(msg("tags-editor-could-not-save"), "error");
  };
  // A tag lives in one of two places: in the block's `tags::` property (where this control WRITES
  // it — the ONE property writer, `writeTagPropertyDelta`, exactly like every other row of the
  // panel) or inline in the text (`Note #fruit`, which the outline shows as prose). Removing goes
  // through `removeTagAnywhere`, so the × takes a tag off however the block came by it, and adding
  // never touches the text (ADR 0095). `tagFields.ts` owns what a tag GIVES the block; these two
  // writers own where the tag itself lives, and neither is a raw-text edit of prose.
  const remove = (tag: string) => {
    // The tags the block KEEPS once this one is gone: a property another tag still declares is
    // never taken back (tagFields.ts), and the caller knows the block's tags, not that module.
    const remaining = current().filter((each) => each.toLowerCase() !== tag.toLowerCase());
    const drop = (): boolean => removeTagAnywhere(props.id, tag);
    if (removeTagWithFields(props.id, tag, remaining, drop)) props.onChanged?.();
    else pushToast(msg("tags-editor-could-not-save"), "error");
  };
  const add = (name: string) => {
    const tag = bareTag(name);
    if (!tag || taken().has(tag.toLowerCase())) { setQuery(""); return; }
    write(tag);
    setQuery("");
    setActive(0);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive(Math.min(activeIndex() + 1, rowCount() - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(Math.max(activeIndex() - 1, 0)); }
    else if (e.key === "Enter") {
      e.preventDefault();
      // Enter TAKES the highlighted row: a suggestion, or the Create row the typed name
      // itself makes (a brand-new tag must never require a page first).
      accept();
    } else if (e.key === "Tab") {
      // Tab is an acceptance, not an Escape — the inline dropdown's own rule. Only a box
      // with nothing at all to take leaves, where Tab means "I am done here".
      e.preventDefault();
      if (!accept()) props.onClose();
    } else if (e.key === "Escape") { e.preventDefault(); props.onClose(); }
    else if (e.key === "Backspace" && query() === "") {
      const last = current()[current().length - 1];
      if (last) { e.preventDefault(); remove(last); }
    }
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
          aria-expanded={rowCount() > 0}
          aria-controls="tags-editor-list"
          aria-activedescendant={activeRowId()}
          aria-label={t("tags-editor-label")}
          placeholder={t("tags-editor-search")}
          value={query()}
          onInput={(e) => { setQuery(e.currentTarget.value); setActive(0); }}
          onKeyDown={onKeyDown}
        />
        <Show when={rowCount() > 0}>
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
            {/* The row the inline dropdown has and this one lacked (GH: the panel is not a
                dumber input than the editor): the typed name as a tag of its own, with the
                editor's own wording. */}
            <Show when={creates()}>
              <li
                id="tags-editor-create"
                role="option"
                aria-selected={activeIndex() === shown().length}
                class="tags-editor-row tags-editor-create"
                classList={{ active: activeIndex() === shown().length }}
                onMouseEnter={() => setActive(shown().length)}
                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); add(typed()); }}
              >{t("editor-block-create-tag", { name: typed() })}</li>
            </Show>
          </ul>
        </Show>
      </div>
    </FloatingPortal>
  );
}

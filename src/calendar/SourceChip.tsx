import type { JSX } from "solid-js";
import { render } from "../i18n";
import { tagColor } from "../tagColors";
import { sourceTagName, type CalendarSource } from "./collector";

/** One source's toggle chip (§6.3) — the single renderer the calendar panel and the journal
 *  page's calendar faces both use, so a source looks and behaves the same in either.
 *
 *  When the source IS a tag (`tag:Event`), the chip is drawn in that TAG's own colour
 *  (ADR 0087) — the same `--tine-tag-color` slot the inline `#tag`, the tag page and the item
 *  chips read — so a tag is one colour everywhere it appears in the calendar. A source that is
 *  not a tag (a task state, a property) keeps the neutral chip: there is no tag to colour it. */
export function CalendarSourceChip(props: {
  source: CalendarSource;
  /** The source is switched off: its items are off this calendar, and the chip says so. The
   *  tag colour stays, so a hidden tag is still recognisable at a glance. */
  hidden: boolean;
  onToggle: () => void;
}): JSX.Element {
  const tag = () => sourceTagName(props.source);
  const style = () => {
    const color = tag() ? tagColor(tag()!) : undefined;
    return color ? { "--tine-tag-color": color } : undefined;
  };
  return (
    <button
      type="button"
      class="calendar-source"
      classList={{ "calendar-source-off": props.hidden, "calendar-source-tag": tag() !== null }}
      style={style()}
      aria-pressed={!props.hidden}
      data-calendar-source={props.source.id}
      onClick={() => props.onToggle()}
    >
      {render(props.source.label)}
    </button>
  );
}
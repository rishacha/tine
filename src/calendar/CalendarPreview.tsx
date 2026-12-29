import { Show, createEffect, createSignal, type JSX } from "solid-js";
import { tagColor } from "../tagColors";
import { viewportOf } from "../windowRealm";
import { placePopover } from "../components/popoverFit";
import { titleWithoutTag, type CalendarEvent } from "./collector";
import { weekTitle } from "./dates";
import { calendarPreview } from "./preview";

const GAP = 4;
const EDGE = 8;
/** Used until the card has been measured (and in a layout-less test host, where it never is). */
const ESTIMATED = { height: 92, width: 220 };

/** The record behind a chip, shown on hover or focus — the chip itself can only carry a clamped
 *  two lines. Drawn by the calendar SURFACE, not by the chip: a chip clips its children, so the
 *  card lives beside it. It names the block's heading, its FROM and TO clock, the days a span
 *  covers, its tag and the page it lives on — each read from the record, so nothing is invented.
 *  It takes no pointer events of its own: it is a preview, and the chip under it stays the
 *  click/drag target. */
export function CalendarPreview(props: { locale: string }): JSX.Element {
  let card: HTMLDivElement | undefined;
  const [style, setStyle] = createSignal<JSX.CSSProperties>({});
  const event = (): CalendarEvent | undefined => calendarPreview()?.event;
  /** The clock as recorded: one time, or FROM → TO when an end closed the record. */
  const times = (): string | null => {
    const e = event();
    if (!e || e.time === null) return null;
    return e.endTime !== null && e.endField !== null ? `${e.time} → ${e.endTime}` : e.time;
  };
  /** The days a span covers, in the reader's locale — a stay's FROM and TO are different days. */
  const days = (): string | null => {
    const e = event();
    return e && e.end > e.start ? weekTitle([e.start, e.end], props.locale) : null;
  };
  // Place the card under the chip, flipped above it when there is no room below (the app's own
  // placement arithmetic), and keep it inside the viewport's left/right edges.
  createEffect(() => {
    const anchor = calendarPreview();
    if (!anchor || !card) return;
    const viewport = viewportOf(card);
    const height = viewport.visual?.height ?? viewport.height;
    const width = viewport.visual?.width ?? viewport.width;
    const needed = card.offsetHeight || ESTIMATED.height;
    const { flip } = placePopover(needed, height - anchor.anchor.bottom - GAP - EDGE, anchor.anchor.top - GAP - EDGE);
    const left = Math.max(EDGE, Math.min(anchor.anchor.left, width - (card.offsetWidth || ESTIMATED.width) - EDGE));
    setStyle(flip
      ? { left: `${left}px`, bottom: `${height - anchor.anchor.top + GAP}px` }
      : { left: `${left}px`, top: `${anchor.anchor.bottom + GAP}px` });
  });
  return (
    <Show when={calendarPreview()}>
      <div class="calendar-preview" data-calendar-preview ref={card} style={style()}>
        <div class="calendar-preview-head">
          <Show when={event()!.marker}>
            {(marker) => <span class={`block-marker marker-${marker().toLowerCase()}`}>{marker()}</span>}
          </Show>
          <span class="calendar-preview-title">{titleWithoutTag(event()!.title, event()!.tag)}</span>
        </div>
        <Show when={times()}>{(text) => <div class="calendar-preview-times">{text()}</div>}</Show>
        <Show when={days()}>{(text) => <div class="calendar-preview-days">{text()}</div>}</Show>
        <div class="calendar-preview-meta">
          <Show when={event()!.tag}>
            {(tag) => <span class="calendar-preview-tag" style={{ "--tine-tag-color": tagColor(tag()) }}>{`#${tag()}`}</span>}
          </Show>
          <span class="calendar-preview-page">{event()!.row.page}</span>
        </div>
      </div>
    </Show>
  );
}

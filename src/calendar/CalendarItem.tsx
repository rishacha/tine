import { Show, type JSX } from "solid-js";
import { tagColor } from "../tagColors";
import { durationText } from "./dates";
import { titleWithoutTag, type CalendarEvent } from "./collector";

/** One item chip on the calendar (phase 3.4, draggable since 3.8). Its colour is the
 *  block's own `background-color::` when it has one, else its TAG's (ADR 0087) — the same
 *  colour the block's outline row and the tag's page use. Its words are its own: a `#tag` the
 *  block spells is drawn as the tag's BADGE — the tag's colour on the chip's plain surface —
 *  rather than left as the raw `#tag` text, so the tag is read as a tag. Its marker
 *  (TODO/DOING) is drawn as the app's ordinary marker badge, so nothing here invents a new
 *  vocabulary. A span says so with `calendar-item-span`, and the opener is the sheet's own
 *  (`openQueryResult`), so shift/ctrl/meta reach a new tab or the sidebar exactly as they
 *  do from a table row.
 *
 *  With `timed` the chip becomes a WEEK VIEW bar: absolutely placed on its day's hour line
 *  by minutes-from-midnight, and `open` marks an item whose record names no end, so a
 *  default display length is never read as a recorded duration (§6.9).
 *
 *  `onGrab` starts a MOVE and `onResize` a RESIZE from an edge (§6.4). Both are pointer
 *  gestures on the chip; a press that never moves stays an ordinary click, and the view —
 *  not this component — decides what a drag meant. */
export function CalendarItem(props: {
  event: CalendarEvent;
  onOpen: (event: CalendarEvent, e: MouseEvent) => void;
  timed?: { top: string; height: string; left: string; width: string; open: boolean } | undefined;
  onGrab?: ((e: PointerEvent) => void) | undefined;
  onResize?: ((edge: "start" | "end", e: PointerEvent) => void) | undefined;
}): JSX.Element {
  const marker = () => props.event.marker;
  // The chip's accent: the block's OWN `background-color::` when it has one (a colour the
  // user picked for the block), else its tag's colour (ADR 0087) — the same `--tine-tag-color`
  // slot the outline and the tag chips read, so a block never disagrees with itself.
  const accent = () => props.event.color ?? (props.event.tag ? tagColor(props.event.tag) : undefined);
  // The tag's OWN colour for its badge — the tag's, not the chip's accent, which a block's own
  // `background-color::` may have taken: a block that picked a colour still badges its tag in the
  // colour the tag's page declares (ADR 0087).
  const tagStyle = () => {
    const color = props.event.tag ? tagColor(props.event.tag) : undefined;
    return color ? { "--tine-tag-color": color } : undefined;
  };
  // The chip's words, with the tag's own text removed: the tag is drawn once, as its badge.
  const title = () => titleWithoutTag(props.event.title, props.event.tag);
  // The clocks a ZONED record names: each end's time AS RECORDED, with the name its zone has at
  // that instant, and the REAL length between them — what a traveller reads (`09:30 CET →
  // 12:45 EST · 9h15m`). An unzoned record says nothing here: its time is the app's own clock,
  // and the chip already sits at that hour. The hour the app's own frame places it at is on the
  // span's tooltip, so the two readings can never be mistaken for each other.
  const localTime = () => props.event.localTime ?? props.event.time;
  const localEndTime = () => props.event.localEndTime ?? props.event.endTime;
  const zoneText = (): string | null => {
    const zone = props.event.zone;
    const start = localTime();
    if (!zone || start === null) return null;
    const parts = [`${start} ${props.event.zoneLabel ?? zone}`];
    const end = localEndTime();
    if (props.event.endField !== null && end !== null) {
      const arrival = props.event.endZone;
      const named = arrival && arrival !== zone ? props.event.endZoneLabel ?? arrival : null;
      parts.push(`→ ${end}${named ? ` ${named}` : ""}`);
    }
    if (props.event.durationMinutes !== null) parts.push(`· ${durationText(props.event.durationMinutes)}`);
    return parts.join(" ");
  };
  const zoneTooltip = (): string => {
    const start = props.event.time;
    if (start === null) return props.event.title;
    const end = props.event.endTime;
    const span = end !== null && props.event.endField !== null ? `${start}–${end}` : start;
    return `${props.event.title} (${span})`;
  };
  const style = () => ({
    ...(accent() ? { "--tine-tag-color": accent()! } : {}),
    ...(props.timed ? { top: props.timed.top, height: props.timed.height, left: props.timed.left, width: props.timed.width } : {}),
  });
  const edge = (which: "start" | "end") => (e: PointerEvent) => {
    e.stopPropagation();
    props.onResize?.(which, e);
  };
  return (
    <button
      type="button"
      class="calendar-item"
      classList={{
        "calendar-item-span": props.event.end > props.event.start,
        "calendar-item-timed": props.timed !== undefined,
        "calendar-item-open": props.timed?.open === true,
        "calendar-item-grabbable": props.onGrab !== undefined,
      }}
      style={style()}
      title={props.event.title}
      data-calendar-item={props.event.id}
      data-calendar-start={props.event.start}
      data-calendar-end={props.event.end}
      onPointerDown={(event) => {
        event.stopPropagation();
        props.onGrab?.(event);
      }}
      onClick={(event) => {
        event.stopPropagation();
        props.onOpen(props.event, event);
      }}
    >
      {marker() ? <span class={`block-marker marker-${marker()!.toLowerCase()}`}>{marker()}</span> : null}
      <span class="calendar-item-title">{title()}</span>
      <Show when={zoneText()}>
        {(text) => (
          <span
            class="calendar-item-zone"
            data-calendar-zone={props.event.zone ?? undefined}
            data-calendar-duration={props.event.durationMinutes ?? undefined}
            title={zoneTooltip()}
          >
            {text()}
          </span>
        )}
      </Show>
      <Show when={props.event.tag}>
        {(tag) => <span class="calendar-item-tag" style={tagStyle()} data-calendar-tag={tag()}>{`#${tag()}`}</span>}
      </Show>
      <Show when={props.onResize}>
        {(resize) => (
          <>
            <span class="calendar-resize calendar-resize-top" data-calendar-resize="start" onPointerDown={edge("start")} />
            <span class="calendar-resize calendar-resize-bottom" data-calendar-resize="end" onPointerDown={edge("end")} />
          </>
        )}
      </Show>
    </button>
  );
}

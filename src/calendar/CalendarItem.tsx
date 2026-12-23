import { Show, type JSX } from "solid-js";
import { tagColorStyle } from "../tagColors";
import type { CalendarEvent } from "./collector";

/** One item chip on the calendar (phase 3.4, draggable since 3.8). Its colour comes from
 *  its TAG (ADR 0087) — the same colour the tag's page and its chips use — and its marker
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
  const style = () => ({
    ...(tagColorStyle(props.event.tag ?? "") ?? {}),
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
      <span class="calendar-item-title">{props.event.title}</span>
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

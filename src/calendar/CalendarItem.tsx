import { Show, type JSX } from "solid-js";
import { tagColor } from "../tagColors";
import { durationText } from "./dates";
import { titleWithoutTag, type CalendarEvent } from "./collector";
import { hideCalendarPreview, showCalendarPreview } from "./preview";

/** One item chip on the calendar (phase 3.4, draggable since 3.8). Its colour is the
 *  block's own `background-color::` when it has one, else its TAG's (ADR 0087) — the same
 *  colour the block's outline row and the tag's page use. Its words are its own: a `#tag` the
 *  block spells is drawn as the tag's BADGE — the tag's colour on the chip's plain surface —
 *  rather than left as the raw `#tag` text, so the tag is read as a tag. Its marker
 *  (TODO/DOING) is drawn as the app's ordinary marker badge, so nothing here invents a new
 *  vocabulary. A timed record PRINTS its own clock (`09:30`, or `14:00 → 11:00` when an end
 *  closed it): the bar's position alone never names an hour, and a month cell has no hour
 *  lines at all, so an itinerary would otherwise show its days and none of its times. A span
 *  says so with `calendar-item-span`, and the opener is the sheet's own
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
  // 12:45 EST · 9h15m`).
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
  // The record's OWN clock times, printed for EVERY timed item — a bar's position alone never
  // names an hour, and in a month cell (no hour lines at all) the position says nothing. A stay
  // or a booking would otherwise show its day and no time; an all-day item stays bare (it names
  // no clock, so nothing is invented). An unzoned record needs no zone name here: its clock IS
  // the app's own (`time`/`endTime`), which is the clock the grid is drawn in.
  const timeText = (): string | null => {
    if (props.event.zone) return zoneText();
    const start = props.event.time;
    if (start === null) return null;
    const end = props.event.endTime;
    return end !== null && props.event.endField !== null ? `${start} → ${end}` : start;
  };
  const timeTooltip = (): string => {
    const start = props.event.time;
    if (start === null) return props.event.title;
    const end = props.event.endTime;
    const span = end !== null && props.event.endField !== null ? `${start}–${end}` : start;
    return `${props.event.title} (${span})`;
  };
  // What the HOVER shows: the chip's words with the tag's text removed (the tag is drawn as its
  // own badge, so it is named once), its clock, and the tag. A month cell clamps the chip to two
  // lines and a bar can be a sliver, so the hover is where the whole record is readable whatever
  // the cell's width — and an all-day record simply has no clock to add.
  const chipTitle = (): string => {
    const parts = [title()];
    const times = timeText();
    if (times) parts.push(`(${times})`);
    if (props.event.tag) parts.push(`#${props.event.tag}`);
    return parts.join(" · ");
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
      title={chipTitle()}
      data-calendar-item={props.event.id}
      data-calendar-start={props.event.start}
      data-calendar-end={props.event.end}
      onPointerDown={(event) => {
        event.stopPropagation();
        props.onGrab?.(event);
      }}
      // The details behind the chip: shown while the pointer rests on it or while it has keyboard
      // focus, so a clamped chip never hides what the record says (and a keyboard reader gets the
      // same facts). The surface draws the card; the chip only reports where it is.
      onPointerEnter={(event) => showCalendarPreview(props.event, event.currentTarget as HTMLElement)}
      onPointerLeave={() => hideCalendarPreview()}
      onFocus={(event) => showCalendarPreview(props.event, event.currentTarget as HTMLElement)}
      onBlur={() => hideCalendarPreview()}
      onClick={(event) => {
        event.stopPropagation();
        props.onOpen(props.event, event);
      }}
    >
      {/* The item is a CARD, the same shape as its hover preview: the clock on its own line, the
          heading (with its marker) wrapping beneath it, then the tag. Each line is a block, so the
          words wrap instead of being clamped — a month cell grows to fit its day rather than
          hiding what the record says. A bar on an hour line cannot grow past its duration, so it
          keeps its height and shows as much of this card as fits (`min-height` gives a sliver its
          clock and heading); the hover preview carries the whole record. */}
      <Show when={timeText()}>
        {(text) => (
          <span
            class={props.event.zone ? "calendar-item-zone" : "calendar-item-time"}
            data-calendar-zone={props.event.zone ?? undefined}
            data-calendar-time={props.event.zone ? undefined : props.event.time ?? undefined}
            data-calendar-duration={props.event.zone ? props.event.durationMinutes ?? undefined : undefined}
            title={timeTooltip()}
          >
            {text()}
          </span>
        )}
      </Show>
      <span class="calendar-item-title">
        {marker() ? <span class={`block-marker marker-${marker()!.toLowerCase()}`}>{marker()}</span> : null}
        {title()}
      </span>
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

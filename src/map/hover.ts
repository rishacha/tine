import { createSignal } from "solid-js";
import type { GeoValue } from "./geo";

/** The place a pointer is resting on, with the viewport rect its own trigger reported —
 *  the same shape the calendar's preview uses, for the same reason: a chip is a small
 *  clipped box, so the map square a chip offers cannot be drawn inside it. */
export interface MapHoverAnchor {
  place: GeoValue;
  anchor: { top: number; bottom: number; left: number; right: number };
}

const [hover, setHover] = createSignal<MapHoverAnchor | null>(null);

/** The place to show a square for, or null. Read by the ONE `<MapHoverCard>` a surface
 *  mounts; every surface shares the signal, so only one square is ever open. */
export const mapHover = hover;

/** Show `place` beside `trigger`. Called on pointer-enter AND on keyboard focus, so the
 *  map is reachable without a pointer (the rule the calendar's preview follows). */
export function showMapHover(place: GeoValue, trigger: HTMLElement): void {
  const rect = trigger.getBoundingClientRect();
  setHover({ place, anchor: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right } });
}

/** Hide the square: on pointer-leave, on blur, and whenever the surface's own state moves,
 *  so no square outlives the value it describes. */
export function hideMapHover(): void {
  setHover(null);
}

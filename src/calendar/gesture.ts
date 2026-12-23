import { createSignal, onCleanup, type Accessor } from "solid-js";
import { isHTMLElementNode, onEachWindow } from "../windowRealm";
import type { CalendarEvent } from "./collector";
import { planMove, planResize, writeTimeEdit, type DragPlan, type Slot, type SurfacePoint } from "./drag";
import { addDays, minutesOfDay, MINUTES_PER_DAY } from "./dates";

/** What a gesture is doing to an item (§6.4): move it, or drag one of its edges. */
export type { SurfacePoint } from "./drag";

/** What a gesture is doing to an item (§6.4): move it, or drag one of its edges. */
export type GestureKind = "move" | "start" | "end";

/** A gesture in flight: the item, where the pointer last planned it, and the slot that
 *  plan came from. Views render their own ghost from this — a bar on the hour line, a
 *  marker in a month cell — so the ghost always agrees with the plan that will be written. */
export interface GestureState {
  event: CalendarEvent;
  kind: GestureKind;
  plan: DragPlan;
  slot: Slot;
  point: SurfacePoint;
}

export interface GestureHost {
  /** The element the pointer is measured against: the hour grid in a week, the month grid
   *  in a month. Null while the panel is not mounted. */
  surface: () => HTMLElement | null | undefined;
  /** Which slot a surface-relative point falls in, or null outside the calendar — a drop
   *  outside writes nothing at all. */
  slotAt: (point: SurfacePoint) => Slot | null;
  /** Whether this item can be resized: a timed bar on a week's hour line. */
  resizable: (event: CalendarEvent) => boolean;
  /** The display length of an item that records no end (§6.9). */
  openMinutes: number;
  snapMinutes: number;
  minMinutes: number;
  /** Commit the plan — one plan per gesture, inside the gesture's own undo step. */
  commit: (event: CalendarEvent, plan: DragPlan) => void;
}

/** How far the pointer must travel before a press counts as a DRAG rather than a click —
 *  a click opens the block, a drag edits its time, and the two must never both happen. */
const DRAG_THRESHOLD_PX = 4;


/** Pointer gestures for the calendar (§6.4): grab an item or one of its edges, follow the
 *  pointer with a ghost, and write ONE plan on release. `Esc` cancels. This owns the
 *  pointer capture, the escape key, the in-flight state and the click/drag distinction; the
 *  VIEW owns every pixel, because only it knows where its days and hours are. */
export function createCalendarGesture(host: GestureHost): {
  state: Accessor<GestureState | null>;
  grab: (event: CalendarEvent, kind: GestureKind, e: PointerEvent) => void;
  cancel: () => void;
  /** True once, right after a drag, so the item's click does not also navigate. */
  consumeDraggedClick: () => boolean;
  /** Forget a press that did not move (the view calls this from its own click handler). */
  clearPress: () => void;
} {
  const [state, setState] = createSignal<GestureState | null>(null);
  let captured: { element: HTMLElement; pointerId: number } | null = null;
  let startAt: { x: number; y: number } | null = null;
  /** Where inside the item the pointer grabbed it, in minutes. Moving an item means moving
   *  the point the user took hold of, not snapping the item's START under the pointer — a
   *  bar grabbed at 09:45 of a 09:30–10:00 bar must not jump to 09:45. */
  let grabOffset = 0;
  let dragged = false;
  let swallowClick = false;

  const pointOf = (e: PointerEvent): SurfacePoint | null => {
    const surface = host.surface();
    if (!surface) return null;
    const rect = surface.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top, width: rect.width, height: rect.height };
  };

  /** The item's own start under the pointer: the slot, shifted back by the grab offset, so
   *  a drag carries the point the user held. Crossing midnight moves the day with it. */
  const startSlot = (kind: GestureKind, slot: Slot): Slot => {
    if (kind !== "move" || slot.minutes === null || grabOffset === 0) return slot;
    const shifted = slot.minutes - grabOffset;
    return shifted >= 0
      ? { day: slot.day, minutes: shifted }
      : { day: addDays(slot.day, -1), minutes: shifted + MINUTES_PER_DAY };
  };

  const planFor = (event: CalendarEvent, kind: GestureKind, slot: Slot): DragPlan =>
    kind === "move"
      ? planMove(event, startSlot(kind, slot), { openMinutes: host.openMinutes, snapMinutes: host.snapMinutes })
      : planResize(event, slot, kind, { minMinutes: host.minMinutes, snapMinutes: host.snapMinutes, openMinutes: host.openMinutes });

  const release = () => {
    if (captured) {
      try {
        captured.element.releasePointerCapture?.(captured.pointerId);
      } catch {
        // Capture is a nicety: losing it never blocks the write path.
      }
    }
    captured = null;
    startAt = null;
  };

  const cancel = () => {
    release();
    dragged = false;
    setState(null);
  };

  const finish = () => {
    const active = state();
    const moved = dragged;
    // A press that never moved is a CLICK: it opens the block and writes nothing.
    swallowClick = moved;
    cancel();
    if (active && moved) host.commit(active.event, active.plan);
  };

  const move = (e: PointerEvent) => {
    const active = state();
    if (!active || !startAt) return;
    if (Math.hypot(e.clientX - startAt.x, e.clientY - startAt.y) > DRAG_THRESHOLD_PX) dragged = true;
    if (!dragged) return;
    const point = pointOf(e);
    if (!point) return;
    const slot = host.slotAt(point);
    if (!slot) return;
    setState({ ...active, plan: planFor(active.event, active.kind, slot), slot, point });
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && state()) {
      e.preventDefault();
      cancel();
    }
  };

  const grab = (event: CalendarEvent, kind: GestureKind, e: PointerEvent) => {
    if (e.button !== 0) return;
    if (kind !== "move" && !host.resizable(event)) return;
    const point = pointOf(e);
    if (!point) return;
    const slot = host.slotAt(point);
    if (!slot) return;
    e.preventDefault();
    e.stopPropagation();
    startAt = { x: e.clientX, y: e.clientY };
    const eventMinutes = minutesOfDay(event.time);
    grabOffset = eventMinutes !== null && slot.minutes !== null ? slot.minutes - eventMinutes : 0;
    dragged = false;
    const element = isHTMLElementNode(e.currentTarget) ? e.currentTarget : null;
    captured = element ? { element, pointerId: e.pointerId } : null;
    if (captured) captured.element.setPointerCapture?.(e.pointerId);
    setState({ event, kind, plan: planFor(event, kind, slot), slot, point });
  };

  // The gesture lives in every Tine window (a popup may hold the calendar), so it listens
  // through the realm helper rather than the global `window` (windowRealm.guard).
  onCleanup(onEachWindow((win) => {
    win.addEventListener("pointermove", move, true);
    win.addEventListener("pointerup", finish, true);
    win.addEventListener("pointercancel", cancel, true);
    win.addEventListener("keydown", onKey, true);
    return () => {
      win.removeEventListener("pointermove", move, true);
      win.removeEventListener("pointerup", finish, true);
      win.removeEventListener("pointercancel", cancel, true);
      win.removeEventListener("keydown", onKey, true);
      release();
    };
  }));

  return {
    state,
    grab,
    cancel,
    consumeDraggedClick: () => {
      const answer = swallowClick;
      swallowClick = false;
      return answer;
    },
    clearPress: () => {
      swallowClick = false;
    },
  };
}

/** Apply a plan through the guarded document layer, and answer whether it was written —
 *  the panel shows a toast when a read-only page refused it, and the item then keeps the
 *  store's own answer rather than the ghost (§6.4's snap-back). */
export function commitTimeEdit(event: CalendarEvent, plan: DragPlan): boolean {
  return writeTimeEdit(event, plan);
}

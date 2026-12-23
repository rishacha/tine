import { createSignal } from "solid-js";

// Whether the calendar panel is open.
//
// Page-side view state, not a saved preference (ADR 0083): opening the panel is one
// signal flip, and the expensive parts — the query for each configured source, and the
// calendar chunk itself — start only when it is open. The panel is mounted from
// `App.tsx` beside the agent panel, NOT as a third `SidebarItem` (`ui.ts` has only a few
// lines of ratchet slack).

export const [calendarPanelOpen, setCalendarPanelOpen] = createSignal(false);

export function openCalendarPanel(): void {
  setCalendarPanelOpen(true);
}

export function closeCalendarPanel(): void {
  setCalendarPanelOpen(false);
}

export function toggleCalendarPanel(): void {
  setCalendarPanelOpen((open) => !open);
}

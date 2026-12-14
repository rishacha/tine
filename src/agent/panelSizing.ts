// The agent panel's width: the same idea as the sidebars' sizing, for the panel that
// docks to the right of them.
//
// Two bounds matter, and both come from the reference sidebar's rules (GH #521) so
// the two right-docked surfaces cannot disagree: at most 70% of the window, and never
// so wide that the main pane drops below its minimum — counting the left sidebar, and
// the reference sidebar too when it is open, because both would be on screen at once.
//
// Device-local, like the sidebar widths: a width is a property of this screen, not of
// the graph.

import { createSignal } from "solid-js";
import { msg } from "../i18n";
import { MAIN_PANE_MIN, RIGHT_MAX_WINDOW_FRACTION, leftSidebarReserve } from "../sidebarSizing";
import { pushToast } from "../toasts";
import { rightSidebarOpen, rightSidebarWidth } from "../ui";
import { mainWindow, viewportOf } from "../windowRealm";

const W_KEY = "logseq-claude.agentPanelWidth";
/** Narrow enough to be a chat column, wide enough for a code block in an answer. */
export const AGENT_MIN = 320;
/** Sanity bound on a stored width; the live bound is `agentPanelMaxWidth`. */
const STORED_CAP = 4096;

function loadAgentPanelWidth(): number {
  try {
    const value = Number(localStorage.getItem(W_KEY));
    if (value >= AGENT_MIN && value <= STORED_CAP) return value;
  } catch {
    if (typeof localStorage !== "undefined") {
      pushToast(msg("sidebar-sizing-could-not-load-right-sidebar-width"), "error");
    }
  }
  return 400;
}

export const [agentPanelWidth, setAgentPanelWidth] = createSignal(loadAgentPanelWidth());

export function persistAgentPanelWidth(): void {
  try {
    localStorage.setItem(W_KEY, String(agentPanelWidth()));
  } catch {
    pushToast(msg("sidebar-sizing-could-not-save-right-sidebar-width"), "error");
  }
}

function currentWindowWidth(): number {
  const width = viewportOf(mainWindow).width;
  return width > 0 ? width : 1280; // no layout (node-pool tests): a typical laptop window
}

/** Widest the panel may be in a window `windowWidth` px wide. Never below AGENT_MIN:
 * a bound cannot make the panel unusable. Pure; O(1). */
export function agentPanelMaxWidth(windowWidth: number = currentWindowWidth()): number {
  const sidebars = leftSidebarReserve() + (rightSidebarOpen() ? rightSidebarWidth() : 0);
  const byFraction = windowWidth * RIGHT_MAX_WINDOW_FRACTION;
  const byMainPane = windowWidth - sidebars - MAIN_PANE_MIN;
  return Math.max(AGENT_MIN, Math.floor(Math.min(byFraction, byMainPane)));
}

/** Set the width in pixels, clamped exactly as dragging. O(1); persisted only by
 * `commitAgentPanelWidth`, so a drag writes storage once, on release. */
export function resizeAgentPanel(width: number, windowWidth: number = currentWindowWidth()): void {
  setAgentPanelWidth(Math.min(agentPanelMaxWidth(windowWidth), Math.max(AGENT_MIN, width)));
}

/** Persist the current width on this device. O(1); failure shows a toast. */
export function commitAgentPanelWidth(): void {
  persistAgentPanelWidth();
}

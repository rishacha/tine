import { createSignal } from "solid-js";
import type { FeatureState } from "./runtime/protocol";

// The window's one copy of the agent's feature state.
//
// Rust owns the state; this is the page's view of it, and it exists so the panel and
// Settings cannot disagree. The flow that needs it: the panel says "no key saved",
// the user clicks through to Settings → Agent, pastes a key — and the panel, still
// open behind the dialog, must stop saying it. A per-view copy of the state would
// keep the stale answer until the panel was closed and reopened.

export const [agentState, setAgentState] = createSignal<FeatureState | null>(null);

/** Record what Rust just said. Called by every read and write in `AgentHost`, and by
 *  a view that read the state on its own. */
export function publishAgentState(state: FeatureState): FeatureState {
  setAgentState(state);
  return state;
}

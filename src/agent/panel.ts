import { createSignal } from "solid-js";

// Whether the agent panel is open.
//
// Page-side view state, not a saved preference: opening the panel costs one settings
// read, and the expensive part (the worker, and the SDK inside it) starts on the
// first prompt, never on open. So a user can look at the panel, read what it says,
// and close it again without paying for any of it.

export const [agentPanelOpen, setAgentPanelOpen] = createSignal(false);

export function openAgentPanel(): void {
  setAgentPanelOpen(true);
}

export function closeAgentPanel(): void {
  setAgentPanelOpen(false);
}

export function toggleAgentPanel(): void {
  setAgentPanelOpen((open) => !open);
}

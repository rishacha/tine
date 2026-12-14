// The device settings the agent keeps in Rust's settings file, named once here.
//
// Rust owns these keys (`src-tauri/src/agent/mod.rs` reads them through
// `settings::device_bool` / `get_app_string`); this module is the webview's copy of
// the names, and `settings.test.ts` reads the Rust source so the two stay in step.
// Nothing graph-scoped: the agent's settings are device-local, which is why the
// values sync only as ordinary narrowing-safe records (05-sync-and-storage.md).

/** The Settings → Agent on/off flag. Off by default, and read by Rust on every run. */
export const AGENT_ENABLED_KEY = "agent_enabled";

/** The model a run uses unless the caller names another. */
export const AGENT_MODEL_KEY = "agent_openrouter_model";

/** The model new installs start with: OpenRouter's own router. */
export const AGENT_DEFAULT_MODEL = "openrouter/auto";

/** The mode a new conversation starts in. Read by the panel, never by Rust: with no
 *  tools yet the mode only changes the instruction the agent works under, and the
 *  tool policy it will select once Phase 2 ships write tools. */
export const AGENT_MODE_KEY = "agent_mode";

/**
 * Plan or Act.
 *
 * The distinction is about what the agent may *do*, not what it may say: Act is the
 * default (answer, and act when it can), while Plan is read-only by instruction —
 * so a user can ask "what would you change?" without risking a change. When the
 * write tools land, the same value selects the tool policy (plan denies writes
 * outright rather than asking; `.plans/agent/06-phases.md` Phase 3).
 */
export type AgentMode = "plan" | "act";

/** Act unless a stored preference says otherwise. */
export const AGENT_DEFAULT_MODE: AgentMode = "act";

/** A stored value, narrowed: anything that is not `plan` is Act. */
export function toAgentMode(value: string | null | undefined): AgentMode {
  return value === "plan" ? "plan" : "act";
}

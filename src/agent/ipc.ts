// Tauri IPC for the agent, and the only file under `src/agent/` that imports
// `@tauri-apps/api`.
//
// Deliberately **not** `src/backend.ts`: that wrapper injects the graph binding
// generation and reports per-command timings for graph-scoped work, and the model
// proxy is neither (it touches no graph). `backend.ts` also carries a guard that
// pins the backend-method call sites of each function (src/lateLanding.guard.test.ts),
// which a new subsystem should not have to join for one call.
//
// This module must run on the **page**, never in the worker: `@tauri-apps/api`
// reads `window.__TAURI_INTERNALS__` / `window.__TAURI_EVENT_PLUGIN_INTERNALS__`,
// and a Worker has no `window`. That is the reason the page sits between Rust and
// the loop at all.

import type { AgentDelta, FeatureState, ModelCall, StreamEnd } from "./runtime/protocol";
import type { ModelChoice } from "./models";
import type { StoredHistory } from "./history";

/** Unsubscribe from one event. */
export type Unlisten = () => void;

/**
 * What OpenRouter says this key and this account have spent (`agent_account_usage`).
 *
 * Every figure is optional, and an absent one means the provider did not report it —
 * a key with no spend limit has no `limit`, an account that never bought credits has
 * no `totalCredits`. The panel shows absence as absence: "no limit set" is not "$0".
 * `isFreeTier` comes from the provider too.
 */
export interface AccountUsage {
  limit?: number;
  limitRemaining?: number;
  usage?: number;
  totalCredits?: number;
  totalUsage?: number;
  label?: string;
  isFreeTier: boolean;
}

/** The page's view of Rust, injectable so the host is testable without Tauri. */
export interface AgentIpc {
  /** Whether the agent may run, and with what model. */
  featureState: () => Promise<FeatureState>;
  /** Store the key. Resolves with the state after storing; the key is never echoed. */
  setSecret: (key: string) => Promise<FeatureState>;
  /** Forget the stored key. An environment key is untouched. */
  clearSecret: () => Promise<FeatureState>;
  /** Write a device boolean (the agent's on/off flag). */
  setAppBool: (key: string, value: boolean) => Promise<void>;
  /** Write a device string (the chosen model). */
  setAppString: (key: string, value: string) => Promise<void>;
  /** Read a device string, or the fallback (the agent's mode). */
  getAppString: (key: string, fallback: string) => Promise<string>;
  /** Start a model call; resolves with the stream id used to abort it. */
  startModelCall: (call: ModelCall) => Promise<string>;
  /** The OpenRouter model list. Read-only, and usable with the feature off: the
   *  catalogue endpoint is public. */
  modelsCatalog: () => Promise<ModelChoice[]>;
  /** What the key and the account have spent, asked of OpenRouter. Needs a key, and
   *  needs no graph: it is a request the user makes, not a run. */
  accountUsage: () => Promise<AccountUsage>;
  /** The durable conversation history (app data, not the graph), or an empty document
   *  on the first run. */
  historyLoad: () => Promise<StoredHistory>;
  /** Write the whole history document back. Rust owns the file, its version and its
   *  caps; this only carries the list. */
  historySave: (document: StoredHistory) => Promise<unknown>;
  /** Abort a model call. `false` means it had already finished. */
  abortModelCall: (streamId: string) => Promise<boolean>;
  onModelDelta: (handler: (streamId: string, delta: AgentDelta) => void) => Promise<Unlisten>;
  onModelEnd: (handler: (streamId: string, end: StreamEnd) => void) => Promise<Unlisten>;
}

/** The real IPC, lazily importing the Tauri API so nothing loads when the feature
 *  is off. */
export function tauriIpc(): AgentIpc {
  return {
    async featureState() {
      const { invoke } = await import("@tauri-apps/api/core");
      return invoke<FeatureState>("agent_feature_state");
    },
    async setSecret(key) {
      const { invoke } = await import("@tauri-apps/api/core");
      return invoke<FeatureState>("agent_secret_set", { key });
    },
    async clearSecret() {
      const { invoke } = await import("@tauri-apps/api/core");
      return invoke<FeatureState>("agent_secret_clear");
    },
    // The generic device-settings commands, called directly rather than through
    // `src/backend.ts`: that wrapper is for graph-scoped work and carries a guard
    // pinning its call sites (src/lateLanding.guard.test.ts). The agent's settings
    // are device-local, so nothing here needs the graph binding generation.
    async setAppBool(key, value) {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke<void>("set_app_bool", { key, value });
    },
    async setAppString(key, value) {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke<void>("set_app_string", { key, value });
    },
    async getAppString(key, fallback) {
      const { invoke } = await import("@tauri-apps/api/core");
      return invoke<string>("get_app_string", { key, default: fallback });
    },
    async startModelCall(call) {
      const { invoke } = await import("@tauri-apps/api/core");
      return invoke<string>("agent_model_start", { request: call });
    },
    async modelsCatalog() {
      const { invoke } = await import("@tauri-apps/api/core");
      return invoke<ModelChoice[]>("agent_models_catalog");
    },
    async accountUsage() {
      const { invoke } = await import("@tauri-apps/api/core");
      return invoke<AccountUsage>("agent_account_usage");
    },
    // The durable conversation history lives in app data beside the secret store, not
    // in the graph: it survives a graph change, and it carries nothing graph-specific
    // (src-tauri/src/agent/history.rs).
    async historyLoad() {
      const { invoke } = await import("@tauri-apps/api/core");
      return invoke<StoredHistory>("agent_history_load");
    },
    async historySave(document) {
      const { invoke } = await import("@tauri-apps/api/core");
      return invoke<unknown>("agent_history_save", { document });
    },
    async abortModelCall(streamId) {
      const { invoke } = await import("@tauri-apps/api/core");
      return invoke<boolean>("agent_model_abort", { streamId });
    },
    async onModelDelta(handler) {
      const { listen } = await import("@tauri-apps/api/event");
      return listen<{ streamId: string; delta: AgentDelta }>("agent-model-delta", (event) => {
        handler(event.payload.streamId, event.payload.delta);
      });
    },
    async onModelEnd(handler) {
      const { listen } = await import("@tauri-apps/api/event");
      return listen<{ streamId: string; end: StreamEnd }>("agent-model-ended", (event) => {
        handler(event.payload.streamId, event.payload.end);
      });
    },
  };
}

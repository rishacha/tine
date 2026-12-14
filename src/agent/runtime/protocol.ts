// The wire types shared with `src-tauri/src/agent/protocol.rs`, and the protocol
// between the page and its agent worker.
//
// Two boundaries live here, and they are deliberately different:
//
//   Rust ──IPC(events)──► page ──postMessage──► worker
//
// The **Rust** boundary carries `AgentDelta`s: one normalized frame per SSE
// event, with provider field names (`cachedTokens`, `cost`) spelled once, in
// Rust. The **worker** boundary carries whole SDK requests and responses, because
// the worker is the only place the SDK exists.
//
// Why the page sits in the middle: `@tauri-apps/api` reaches `window`
// (`window.__TAURI_INTERNALS__`, `window.__TAURI_EVENT_PLUGIN_INTERNALS__`), and
// a Web Worker has no `window`. So the page owns every IPC call and the worker
// owns the loop — which also keeps the worker testable with a fake port.

/** One normalized frame from Rust (`AgentDelta`). */
export type AgentDelta =
  | { kind: "text"; text: string }
  | { kind: "reasoning"; text: string }
  | {
      kind: "toolCall";
      index: number;
      id?: string;
      name?: string;
      arguments?: string;
    }
  | { kind: "usage"; usage: Usage }
  | { kind: "finish"; reason: FinishReason; native?: string; requestId?: string };

/** OpenRouter's accounting, as Rust normalized it. */
export interface Usage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** Tokens read *from* the provider's cache. */
  cachedTokens: number;
  /** Tokens written *to* an explicit cache. */
  cacheWriteTokens: number;
  reasoningTokens: number;
  /** Credits OpenRouter charged, when it reported them. */
  cost?: number;
  isByok: boolean;
}

/** The SDK's finish-reason vocabulary. */
export type FinishReason =
  | "stop"
  | "tool-calls"
  | "max-tokens"
  | "content-filter"
  | "error"
  | "unknown";

/** The SDK's provider-error classes. */
export type ProviderErrorClass = "auth" | "context_window_exceeded" | "unknown";

/** A failure, shaped for the SDK's `finish` event. */
export interface StreamError {
  message: string;
  code?: number;
  class: ProviderErrorClass;
  retryable: boolean;
  status?: number;
}

/** How a stream ended (`StreamEnd`). */
export interface StreamEnd {
  ok: boolean;
  reason?: FinishReason;
  usage?: Usage;
  /** The last usage object seen, merged into the terminal usage. */
  error?: StreamError;
}

/** The body of a model call: everything the adapter builds except the model id,
 *  which Rust owns (the page fills it from `agent_feature_state`). */
export interface ModelCallBody {
  /** OpenRouter-shaped messages built from the SDK's transcript. */
  messages: unknown[];
  tools?: unknown[];
  toolChoice?: unknown;
  maxTokens?: number;
  temperature?: number;
  provider?: unknown;
}

/** A model call as the page sends it to Rust. */
export type ModelCall = ModelCallBody & { model: string };

/** The agent's feature state, from `agent_feature_state`. */
export interface FeatureState {
  enabled: boolean;
  hasKey: boolean;
  model: string;
  /** Which key a run uses, when there is one. */
  keySource?: "store" | "environment";
  /** A hint identifying the key without being one ("sk-o…cdef"). */
  keyHint?: string;
  /** Where a *stored* key lives. Absent when no store could be opened. */
  backend?: "os-vault" | "app-data-file";
  /** Why a stored key could not be read (a locked keychain, an unreadable file).
   *  Present so the UI never says "no key" when the truth is "cannot tell". */
  keyError?: string;
}

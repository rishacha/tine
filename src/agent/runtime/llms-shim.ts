// Arguments for the spike shim, unchanged in the app: `@cline/agents` is published
// as a `bun build --target node` bundle whose only externals are `nanoid` and
// three names from `@cline/llms`, and `@cline/llms`'s `browser` condition maps to
// a 3.2 MB catalog bundle that exports none of them — so a webview build fails
// outright without this alias (ADR 0081, verified by `.plans/agent/spike/`).
//
// Tine only ever uses the `{ model }` form, so:
//   * `createGateway` is unreachable — the provider form is never configured;
//   * `classifyProviderError` / `isRetryableProviderError` are the fallback the
//     runtime uses only when a model's `finish` event omits `errorClass` /
//     `errorRetryable`. Tine's own model sets both from the Rust proxy, which saw
//     the real HTTP status, so these run only for a model that forgets. Both are
//     therefore implemented conservatively rather than faithfully.
//
// Re-check on every SDK bump, and delete this file if upstream fixes the browser
// entry (see `.plans/agent/08-fork-maintenance.md`).

import type { ProviderErrorClass } from "@cline/shared";

/** The provider/gateway form is unused: Tine always supplies its own `AgentModel`. */
export function createGateway(): never {
  throw new Error(
    "tine: the @cline/llms gateway is not available in the webview; supply an AgentModel instead",
  );
}

function flatten(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

/** Fallback classification; the model layer's `finish.errorClass` wins when set. */
export function classifyProviderError(error: unknown): ProviderErrorClass {
  const text = flatten(error).toLowerCase();
  if (/\b(401|403)\b|unauthor|invalid api key|no auth credentials/.test(text)) return "auth";
  if (/context[_ -]?(window|length)|too many tokens|maximum context/.test(text)) {
    return "context_window_exceeded";
  }
  return "unknown";
}

/** Fallback retryability; the model layer's `finish.errorRetryable` wins when set. */
export function isRetryableProviderError(error: unknown): boolean {
  const text = flatten(error).toLowerCase();
  if (/\b(401|403|400|404|422)\b|context[_ -]?(window|length)|too many tokens/.test(text)) {
    return false;
  }
  return /\b(408|409|425|429|5\d\d)\b|rate ?limit|timeout|timed out|econnreset|socket hang up|temporarily unavailable|provider returned error|overloaded/.test(
    text,
  );
}

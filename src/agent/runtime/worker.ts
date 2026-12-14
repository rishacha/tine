// The worker entry: an adapter, not a place for logic.
//
// It holds the window's conversations and moves messages between the page and `Run`.
// Everything with authority (keys, HTTP, tools, policy) is in Rust; everything with
// the SDK is in ./loop; this file only moves messages and bounds what it keeps.

import { Run } from "./loop";
import type { FromWorker, ToWorker, ToolResult } from "./relay";

function post(message: FromWorker): void {
  (globalThis as unknown as { postMessage: (value: unknown) => void }).postMessage(message);
}

/**
 * How many conversations keep a live runtime in this worker.
 *
 * One `Run` holds a whole conversation's transcript in memory, so this is a memory
 * bound rather than a policy: the panel keeps at most `MAX_CONVERSATIONS` (12), and
 * this sits above it so the two do not fight. The least recently used conversation
 * goes first. A conversation whose runtime was dropped is not broken — the next
 * message starts a fresh one and the panel still renders the transcript — it simply
 * loses the *model's* memory of it, which is the outcome to avoid, so the panel's own
 * cap is the one that normally decides.
 */
const MAX_RUNS = 16;

/** Live conversations, keyed by the conversation the page named. */
const runs = new Map<string, Run>();
/** Most recently used conversation first. A plain array: the cap is tiny. */
const recent: string[] = [];

function touch(conversationId: string): void {
  const index = recent.indexOf(conversationId);
  if (index >= 0) recent.splice(index, 1);
  recent.unshift(conversationId);
}

/** Drop the least recently used runtime while over the cap, never the one in use. */
function evict(keeping: string): void {
  while (recent.length > MAX_RUNS) {
    const victim = [...recent].reverse().find((id) => id !== keeping);
    if (victim === undefined) return;
    recent.splice(recent.indexOf(victim), 1);
    runs.delete(victim);
  }
}

function runFor(conversationId: string, model: string): Run {
  const existing = runs.get(conversationId);
  if (existing) return existing;
  const run = new Run({ conversationId, model, post });
  runs.set(conversationId, run);
  return run;
}

(globalThis as unknown as { onmessage: (event: MessageEvent) => void }).onmessage = (
  event: MessageEvent,
): void => {
  const message = event.data as ToWorker | ToolResult;
  if (message.kind === "run") {
    touch(message.conversationId);
    evict(message.conversationId);
    void runFor(message.conversationId, message.model).start(message.input, {
      mode: message.mode,
      model: message.model,
      attachments: message.attachments,
    });
    return;
  }
  if (message.kind === "compact") {
    touch(message.conversationId);
    evict(message.conversationId);
    const run = runs.get(message.conversationId);
    if (!run) {
      // Nothing this worker remembers about the conversation: there is no transcript
      // to summarise. Answer at once, so the panel is not left waiting on a task that
      // will never report.
      post({ kind: "compacted", conversationId: message.conversationId, summary: "" });
      return;
    }
    void run.compact(message.model);
    return;
  }
  if (message.kind === "abort") {
    runs.get(message.conversationId)?.abort();
    return;
  }
  // Model frames and tool results: route to the conversation they belong to.
  runs.get(message.conversationId)?.deliver(message);
};

post({ kind: "ready" });


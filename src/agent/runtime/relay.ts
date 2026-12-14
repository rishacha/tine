// The page ↔ worker protocol. Imported by both sides, so it must have no
// dependency on Tauri, the SDK or the DOM.
//
// Every message carries the `conversationId` it belongs to, which is also the
// routing key: the worker keeps **one SDK runtime per conversation** (its transcript
// is the conversation's memory) and reuses it for every later turn, so a late frame
// from a cancelled task must be matched to the conversation that is still there —
// and a per-*task* id would be gone by then. The `callId` narrows it to one model
// call, because a conversation only ever has one in flight (src/agent/host.ts).

import type { AgentMode } from "../settings";
import type { AgentDelta, ModelCall, StreamEnd } from "./protocol";

/** An attachment as it crosses the port: a data URL for an image, text for a file. */
export interface WireAttachment {
  name: string;
  kind: "image" | "text";
  mediaType: string;
  data: string;
}

/** Page → worker. */
export type ToWorker =
  /** A user message. `input` may be empty when the message is only attachments. */
  | {
      kind: "run";
      conversationId: string;
      input: string;
      model: string;
      mode: AgentMode;
      attachments?: WireAttachment[];
    }
  /** Summarise this conversation and continue from the summary (context compaction). */
  | { kind: "compact"; conversationId: string; model: string }
  | { kind: "abort"; conversationId: string }
  /** A frame from Rust for a model call this worker asked for. */
  | { kind: "modelDelta"; conversationId: string; callId: string; delta: AgentDelta }
  /** The end of a model call: the finish reason, usage, or a failure. */
  | { kind: "modelEnd"; conversationId: string; callId: string; end: StreamEnd }
  /** The user's decision on a write, after an `approvalRequest`. `reason` is the
   *  panel's own sentence (localized), which the SDK appends its "not a failure"
   *  guidance to before the model reads it. */
  | {
      kind: "approvalResult";
      conversationId: string;
      toolCallId: string;
      approved: boolean;
      reason?: string;
    };

/** Worker → page. */
export type FromWorker =
  /** The loop needs a model call made. The page owns the IPC. */
  | { kind: "modelCall"; conversationId: string; callId: string; call: ModelCall }
  /** A graph read the loop needs made. Only the page has the graph binding and the
   *  IPC, so a tool call is relayed exactly like a model call: the worker holds no
   *  graph, and the page answers with a `ToolResult`. */
  | {
      kind: "toolCall";
      conversationId: string;
      toolCallId: string;
      verb: string;
      args: unknown;
      mode: AgentMode;
      /** True for a write, whose approval the SDK collected before it ran the tool
       *  body. Rust insists on it (`agent::tools::approved`), so this is the worker
       *  saying "the user decided", not the worker deciding. */
      approved?: boolean;
    }
  /** A write the loop needs the user's decision on, before the tool body runs.
   *  The SDK asks (`requestToolApproval`) and the loop relays the question here;
   *  the page renders it and answers with an `ApprovalResult`. */
  | {
      kind: "approvalRequest";
      conversationId: string;
      toolCallId: string;
      toolName: string;
      input: unknown;
    }
  /** A UI-facing runtime event, already trimmed to what can cross a message port. */
  | { kind: "event"; conversationId: string; event: RuntimeEvent }
  | { kind: "done"; conversationId: string; status: string; outputText: string; usage: unknown }
  /** Compaction finished: the summary the conversation continues from. */
  | { kind: "compacted"; conversationId: string; summary: string }
  | { kind: "failed"; conversationId: string; message: string }
  | { kind: "ready" };

/** Page → worker: the outcome of one tool call. */
export interface ToolResult {
  kind: "toolResult";
  conversationId: string;
  toolCallId: string;
  /** False when the read was refused or failed: the model must be told, not shown a
   *  partial answer. */
  ok: boolean;
  /** What the model reads: the graph as text, or the refusal's sentence. */
  output: string;
  /** The refusal's reason, when there was one, so the panel can label the row. */
  reason?: string;
}

/** One write, as the panel is asked to approve it.
 *
 *  `input` is the model's own arguments for the tool — the same object the verb will be
 *  called with — so the card can show what would change. `toolName` is the *tool*, not
 *  the verb, so the panel can label and describe it from the catalog. */
export interface ApprovalRequest {
  toolCallId: string;
  toolName: string;
  input: unknown;
}


/** A trimmed `AgentRuntimeEvent` (no `snapshot`: the UI does not need the whole
 *  transcript on every frame, and it keeps messages small).
 *
 *  Two of the types below are Tine's, not the SDK's: `compact-delta` (a compaction's
 *  summary as it streams) has no SDK event behind it, because compaction is a
 *  request the panel makes rather than a turn of the conversation. */
export interface RuntimeEvent {
  type: string;
  text?: string;
  /** Tool name and output, on `tool-finished`. */
  toolName?: string;
  isError?: boolean;
  toolCallId?: string;
  /** Why a tool call was refused, on `tool-finished` (`plan-is-read-only`, `write`,
   *  `no-graph`, `verb-failed`, `unknown`): the panel labels the row from its catalog
   *  with this, rather than parsing the sentence the model was handed. */
  reason?: string;
  /** The model's finish reason, on `assistant-message`. */
  finishReason?: string;
  /** Usage, on `usage-updated`. */
  usage?: unknown;
  /** A notice, on `status-notice`. */
  message?: string;
  /** The failure text, on `run-failed` (a run that died) and on `tool-finished` (a
   *  read that failed): the text the model was shown, so the user sees the same. */
  error?: string;
}

/** The `type` of the compaction progress event (see `RuntimeEvent`). */
export const COMPACT_DELTA = "compact-delta";


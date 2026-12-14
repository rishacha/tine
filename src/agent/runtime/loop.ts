// The SDK loop, off the main thread.
//
// A `Run` owns one `AgentRuntime` for one **conversation** — not for one message.
// That is the whole design in one line: the runtime's transcript is the
// conversation's memory, so the second message on a `Run` carries the first
// exchange with it (verified against the real SDK: the follow-up request arrives as
// system, user, assistant, user). The worker keeps one `Run` per conversation and
// reuses it for every later turn.
//
// Slice 1 shipped no tools, deliberately, and that is still true: the loop, the
// transport, the transcript and the compaction are what is being built, and a
// tool-free run cannot touch the graph. The default-deny policy is installed anyway,
// so Phase 2 cannot arrive with a tool that quietly runs itself.

import { AgentRuntime, createTool } from "@cline/agents";
import type { ToolApprovalResult } from "@cline/agents";
import type {
  AgentMessage,
  AgentMessagePart,
  AgentRuntimeEvent,
  AgentToolContext,
  ToolApprovalRequest,
} from "@cline/shared";
import { ModelRelay, fileAsText, partsOfType, toolOutputText } from "./model";
import {
  COMPACT_DELTA,
  type FromWorker,
  type RuntimeEvent,
  type ToWorker,
  type ToolResult,
  type WireAttachment,
} from "./relay";
import { toolPolicies, toolsForMode, type GraphToolSpec } from "../tools";
import type { AgentMode } from "../settings";

/// How long one graph read may take before the loop gives up on it. A first read on a
/// large graph can load the store and parse pages, so this is generous; the point is
/// that a wedged read ends the tool call rather than the run.
const TOOL_TIMEOUT_MS = 90_000;

/// What the agent is, in every mode. Kept small on purpose: the agent works on one
/// notes graph and edits are reviewed, so verbosity is not a virtue here.
const BASE_PROMPT =
  "You are Tine's built-in notes-graph assistant, working on the user's Logseq " +
  "notes. Read before you write, prefer small reversible edits, keep the user's " +
  "wording and formatting, and never invent a page or block that does not exist.";

/// Act: answer, and do the work when a tool allows it. The last sentence is
/// load-bearing — with no tools yet, the failure mode is a plausible-sounding claim
/// that something was changed.
const ACT_PROMPT = `${BASE_PROMPT} You are in Act mode: carry out what is asked. If you have no way to make a change, say so plainly rather than implying it is done.`;

/// Plan: read-only by instruction. A user asks what the agent *would* do without
/// risking a change, and the answer has to say clearly that nothing was changed.
const PLAN_PROMPT = `${BASE_PROMPT} You are in Plan mode: work read-only. Describe what you would change and propose concrete edits in your answer, and never claim to have changed anything — you have not.`;

/// The instruction a compaction runs under. It is deliberately about the *task*, not
/// about the notes: what must survive is enough context for the work to continue.
const COMPACT_PROMPT =
  "Summarise the conversation below so that it can be continued from your summary " +
  "alone. Keep every decision, constraint, page or block name, and unresolved " +
  "question; drop pleasantries and repetition. Write the summary, nothing else.";

/// How many model turns one run may take before the SDK gives up. A tool-free run
/// always ends on its first turn; the cap exists so a misbehaving model cannot loop
/// forever once tools arrive (Phase 2).
const MAX_ITERATIONS = 12;

export interface RunOptions {
  /** The conversation this run belongs to; the runtime outlives the task. */
  conversationId: string;
  /** The model the conversation starts on (the panel may change it later). */
  model: string;
  post: (message: FromWorker) => void;
}

/** What one message brings, beyond its text. */
export interface TurnOptions {
  mode: AgentMode;
  /** The model to use from now on, when it differs from the last turn's. */
  model?: string;
  attachments?: readonly WireAttachment[];
}

/** The system prompt for a mode. Pure, so the difference between the modes is a
 *  thing with a test rather than a string buried in a constructor. */
export function systemPrompt(mode: AgentMode): string {
  return mode === "plan" ? PLAN_PROMPT : ACT_PROMPT;
}

/** The failure text a user should read: an Error's message, without the `Error: `
 *  prefix that `String(error)` adds. */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/// Message ids: unique per worker, readable in a log, and no dependency on the SDK's
/// own id generator.
let messageSeq = 0;
function messageId(): string {
  return `msg-${Date.now().toString(36)}-${++messageSeq}`;
}

/**
 * A user turn as the SDK wants it: a plain string when there is nothing attached
 * (which keeps the common transcript minimal), or a message of parts when there is.
 *
 * Text first, then attachments: providers document text-before-media, and a vision
 * model reads the prompt as the user's question about the image.
 */
export function userMessage(
  input: string,
  attachments: readonly WireAttachment[] = [],
): string | AgentMessage {
  if (attachments.length === 0) return input;
  const content: AgentMessagePart[] = [];
  if (input.trim()) content.push({ type: "text", text: input });
  for (const attachment of attachments) {
    if (attachment.kind === "image") {
      content.push({ type: "image", image: attachment.data, mediaType: attachment.mediaType });
    } else {
      content.push({ type: "file", path: attachment.name, content: attachment.data });
    }
  }
  return { id: messageId(), role: "user", content, createdAt: Date.now() };
}

/** The conversation as text, for a compaction prompt. Images become a marker rather
 *  than a data URL: the summary is about the work, and a megabyte of base64 would
 *  cost more context than the conversation it is meant to save. */
export function transcriptText(messages: readonly AgentMessage[]): string {
  const turns: string[] = [];
  for (const message of messages) {
    if (message.role === "tool") continue;
    const text = message.content
      .map((part) => {
        if (part.type === "text") return part.text;
        if (part.type === "image") return "[an image was attached]";
        if (part.type === "file") return fileAsText(part);
        return "";
      })
      .join("")
      .trim();
    if (text) turns.push(`${message.role}: ${text}`);
  }
  return turns.join("\n\n");
}

/** The messages a compacted conversation continues from: the summary, and an
 *  acknowledgement, so the model's own transcript reads as a conversation rather
 *  than as a dangling instruction. */
export function summarySeed(summary: string): AgentMessage[] {
  const now = Date.now();
  return [
    {
      id: messageId(),
      role: "user",
      content: [
        {
          type: "text",
          text: `Here is a summary of our conversation so far; we are continuing from it:\n\n${summary}`,
        },
      ],
      createdAt: now,
    },
    {
      id: messageId(),
      role: "assistant",
      content: [{ type: "text", text: "Understood — continuing from that summary." }],
      createdAt: now,
    },
  ];
}

/**
 * Trim a runtime event to what the page needs.
 *
 * The transcript snapshot is dropped: it is the SDK's own state and sending the
 * whole conversation on every delta would dwarf the text it carries. `null` means
 * the page has no use for this event.
 */
export function trimEvent(event: AgentRuntimeEvent): RuntimeEvent | null {
  switch (event.type) {
    case "assistant-text-delta":
      return { type: event.type, text: event.text };
    case "assistant-reasoning-delta":
      return { type: event.type, text: event.text };
    case "assistant-message":
      return { type: event.type, finishReason: event.finishReason };
    case "tool-started":
      return {
        type: event.type,
        toolName: event.toolCall.toolName,
        toolCallId: event.toolCall.toolCallId,
      };
    case "tool-finished": {
      const result = partsOfType(event.message.content, "tool-result").at(-1);
      const failed = result?.isError === true;
      return {
        type: event.type,
        toolName: result?.toolName,
        toolCallId: result?.toolCallId,
        isError: failed,
        // A failed call's text is what the user needs to see (a refusal's sentence, the
        // graph's own error); a successful one's output is already in the transcript the
        // model reads, so it stays out of the port message.
        ...(failed ? { error: toolOutputText(result?.output).slice(0, 500) } : {}),
      };
    }
    case "usage-updated":
      return { type: event.type, usage: event.usage };
    case "status-notice":
      return { type: event.type, message: event.message };
    case "run-failed":
      return { type: event.type, error: errorText(event.error) };
    default:
      // The remaining events (`run-started`, `message-added`, `turn-*`,
      // `tool-call-delta`, `tool-updated`, `run-finished`) carry only their kind:
      // the page uses them to order the UI, not to render content.
      return { type: event.type };
  }
}

/** One conversation's loop. */
export class Run {
  private readonly relay: ModelRelay;
  /** Mutable: switching mode rebuilds the runtime, seeded with the transcript (the
   *  system prompt is part of the SDK's config, so a mode change is a new runtime). */
  private runtime: AgentRuntime;
  private mode: AgentMode = "act";
  /** Tool calls waiting on the page. One entry per call the loop is blocked on, and
   *  each is removed when its result arrives or the call is aborted — the SDK runs
   *  tools one at a time and never leaves one unanswered on purpose. */
  private readonly waiting = new Map<string, (result: { ok: boolean; output: string }) => void>();
  /** Why a refused tool call was refused, by call id, until its `tool-finished` event
   *  is reported. The page knows the reason (it is the one Rust refuses); the SDK's
   *  event does not carry it, so the loop puts the two together for the panel. */
  private readonly refusals = new Map<string, string>();
  /** Writes waiting on the user, by tool call id. The SDK awaits the promise; the page
   *  answers with an `approvalResult`, and a cancel resolves them all as denied so the
   *  loop never waits on a decision that is not coming. */
  private readonly approvals = new Map<string, (result: ToolApprovalResult) => void>();

  constructor(private readonly options: RunOptions) {
    this.relay = new ModelRelay({ post: options.post }, options.conversationId, options.model);
    this.runtime = this.build("act", []);
  }

  /** A runtime for this conversation under a mode, seeded with its transcript. */
  private build(mode: AgentMode, messages: readonly AgentMessage[]): AgentRuntime {
    const runtime = new AgentRuntime({
      model: this.relay.model(),
      systemPrompt: systemPrompt(mode),
      // The graph tools, as this mode allows them: Plan gets reads only, and a write
      // that arrives anyway is refused by Rust before it can touch the graph.
      tools: toolsForMode(mode).map((spec) =>
        createTool({
          name: spec.name,
          description: spec.description,
          inputSchema: spec.inputSchema,
          timeoutMs: TOOL_TIMEOUT_MS,
          // The body is a relay, not an implementation: the graph lives behind the
          // page's IPC (and behind Rust's allow-list), so this file never sees a page.
          execute: (input: unknown, context: AgentToolContext) =>
            this.askGraph(spec, input, context.toolCallId, context.signal),
        }),
      ),
      // Deny by default, reads auto-approved by name (src/agent/tools.ts explains why).
      toolPolicies: toolPolicies(mode),
      // A write asks the user, through the page. The SDK calls this before the tool
      // body runs, so an approved write reaches `askGraph` and a denied one never does.
      requestToolApproval: (request: ToolApprovalRequest) => this.askApproval(request),
      maxIterations: MAX_ITERATIONS,
      clientName: "tine",
      conversationId: this.options.conversationId,
      messageModelInfo: { id: this.options.model, provider: "openrouter" },
      // Absent rather than empty: an empty array is the same as omitting it, and
      // omitting it keeps the first turn's config identical to Slice 1's.
      ...(messages.length ? { initialMessages: messages } : {}),
    });
    runtime.subscribe((event) => {
      const trimmed = trimEvent(event);
      if (trimmed) {
        // A refused read's reason reaches the panel this way: the SDK's event has the
        // failure text the model read, and the page's answer had the reason.
        if (trimmed.type === "tool-finished" && trimmed.toolCallId) {
          const reason = this.refusals.get(trimmed.toolCallId);
          if (reason) {
            trimmed.reason = reason;
            this.refusals.delete(trimmed.toolCallId);
          }
        }
        this.options.post({
          kind: "event",
          conversationId: this.options.conversationId,
          event: trimmed,
        });
      }
    });
    return runtime;
  }

  /**
   * Switch mode without losing the conversation.
   *
   * The transcript carries over as `initialMessages`, so a user who flips to Plan
   * mid-conversation is planning *this* work, not starting over — which is what the
   * toggle appears to promise.
   */
  private applyMode(mode: AgentMode): void {
    if (mode === this.mode) return;
    this.runtime = this.build(mode, this.runtime.snapshot().messages);
    this.mode = mode;
  }

  /**
   * Run one user message.
   *
   * The model is read per turn, not per conversation: the panel's picker can switch
   * it between messages, and the transcript they apply to is the same one. The mode
   * is applied first, which may rebuild the runtime around the same transcript.
   */
  async start(input: string, turn: TurnOptions = { mode: "act" }): Promise<void> {
    if (turn.model) this.relay.setModel(turn.model);
    this.applyMode(turn.mode);
    try {
      const result = await this.runtime.run(userMessage(input, turn.attachments ?? []));
      this.options.post({
        kind: "done",
        conversationId: this.options.conversationId,
        status: result.status,
        outputText: result.outputText,
        usage: result.usage,
      });
    } catch (error) {
      this.options.post({
        kind: "failed",
        conversationId: this.options.conversationId,
        message: errorText(error),
      });
    }
  }

  /**
   * Compact the conversation: ask the model to summarise it, then continue from the
   * summary alone.
   *
   * The summary streams to the panel as it arrives — a compaction on a long
   * conversation is a real model call, and silence for thirty seconds reads as a
   * hang — and the runtime's transcript is replaced **only** when a summary came
   * back. A failed or empty summarisation must leave the conversation exactly as it
   * was; losing a transcript to a failure would be the worst possible outcome of a
   * feature meant to protect context.
   */
  async compact(model?: string): Promise<void> {
    if (model) this.relay.setModel(model);
    const transcript = transcriptText(this.runtime.snapshot().messages);
    if (!transcript.trim()) {
      // Nothing to compact. Not an error: the panel says so and keeps what is there.
      this.options.post({ kind: "compacted", conversationId: this.options.conversationId, summary: "" });
      return;
    }
    let summary = "";
    let failure: string | null = null;
    try {
      const stream = await this.relay.stream({
        systemPrompt: COMPACT_PROMPT,
        messages: [
          {
            id: messageId(),
            role: "user",
            content: [{ type: "text", text: transcript }],
            createdAt: Date.now(),
          },
        ],
        tools: [],
      });
      for await (const event of stream) {
        if (event.type === "text-delta") {
          summary += event.text;
          this.options.post({
            kind: "event",
            conversationId: this.options.conversationId,
            event: { type: COMPACT_DELTA, text: event.text },
          });
        } else if (event.type === "finish" && event.reason !== "stop") {
          // The provider refused or cut the summarisation short. The relay reports
          // that as a failing `finish` rather than a throw — the runtime's retry
          // logic is not in this path — so it has to be read here, or a refusal
          // would look like an empty summary.
          failure = event.error ?? `The model ended the summary early (${event.reason})`;
        }
      }
    } catch (error) {
      failure = errorText(error);
    }
    if (failure) {
      this.options.post({
        kind: "failed",
        conversationId: this.options.conversationId,
        message: failure,
      });
      return;
    }
    const trimmed = summary.trim();
    if (trimmed) this.runtime.restore(summarySeed(trimmed));
    this.options.post({ kind: "compacted", conversationId: this.options.conversationId, summary: trimmed });
  }

  /**
   * Cancel: stop the model stream (which the page then aborts in Rust) and stop the
   * loop. In-flight frames are dropped rather than drained. The runtime keeps its
   * transcript, so the next message continues the conversation the user interrupted.
   *
   * A write waiting on the user is denied rather than left pending: the SDK's promise
   * would otherwise never settle, and a decision the user is no longer being asked for
   * must not be able to arrive later and run.
   */
  abort(): void {
    this.relay.abandon();
    this.runtime.abort();
    this.denyPendingApprovals("The task was stopped before this change was approved.");
  }

  /**
   * Deliver a page frame. `false` means it belonged to something else.
   *
   * Tool results and approval decisions come through here too: the page answers a tool
   * call and a write's approval question exactly as it answers a model call, over the
   * same port.
   */
  deliver(message: ToWorker | ToolResult): boolean {
    if (message.kind === "toolResult") {
      const settle = this.waiting.get(message.toolCallId);
      if (!settle) return false;
      this.waiting.delete(message.toolCallId);
      if (message.reason) this.refusals.set(message.toolCallId, message.reason);
      settle({ ok: message.ok, output: message.output });
      return true;
    }
    if (message.kind === "approvalResult") {
      const settle = this.approvals.get(message.toolCallId);
      if (!settle) return false;
      this.approvals.delete(message.toolCallId);
      settle(
        message.reason === undefined
          ? { approved: message.approved }
          : { approved: message.approved, reason: message.reason },
      );
      return true;
    }
    return this.relay.deliver(message);
  }

  /**
   * Ask the page for one graph tool call, and hand the SDK the text.
   *
   * A refusal arrives as a thrown error, because that is how the SDK records a tool
   * error: the model gets the refusal's sentence as the tool result and stops instead
   * of retrying a write it is not allowed to make.
   */
  private askGraph(
    spec: GraphToolSpec,
    args: unknown,
    toolCallId: string | undefined,
    signal: AbortSignal | undefined,
  ): Promise<string> {
    const id = toolCallId ?? `tool-${++toolSeq}`;
    return new Promise<string>((resolve, reject) => {
      const settle = (result: { ok: boolean; output: string }) => {
        signal?.removeEventListener("abort", aborted);
        if (result.ok) resolve(result.output);
        else reject(new Error(result.output));
      };
      const aborted = () => {
        // The SDK stops waiting (its per-tool timeout, or the user pressing Stop); the
        // entry must not outlive the call it was for.
        this.waiting.delete(id);
        reject(new Error("The graph read was cancelled."));
      };
      this.waiting.set(id, settle);
      signal?.addEventListener("abort", aborted, { once: true });
      this.options.post({
        kind: "toolCall",
        conversationId: this.options.conversationId,
        toolCallId: id,
        verb: spec.verb,
        args,
        mode: this.mode,
        // A write only reaches here because the SDK collected the user's decision first
        // (a tool that needs approval is denied outright when nothing can ask), so the
        // decision travels with the call — and Rust refuses a write without it.
        ...(spec.class === "write" ? { approved: true } : {}),
      });
    });
  }

  /**
   * Ask the user to approve one write.
   *
   * The question goes to the page and the promise waits there: the SDK is blocked on
   * this, and nothing runs until it answers. A denied write is recorded by the SDK as an
   * error tool result carrying our reason plus its own "not a failure" guidance, so the
   * model asks rather than retrying.
   */
  private askApproval(request: ToolApprovalRequest): Promise<ToolApprovalResult> {
    const id = request.toolCallId ?? `approval-${++toolSeq}`;
    return new Promise<ToolApprovalResult>((resolve) => {
      this.approvals.set(id, resolve);
      this.options.post({
        kind: "approvalRequest",
        conversationId: this.options.conversationId,
        toolCallId: id,
        toolName: request.toolName,
        input: request.input,
      });
    });
  }

  /** Deny every write still waiting on the user, so the SDK's promise settles. */
  private denyPendingApprovals(reason: string): void {
    for (const [id, resolve] of this.approvals) {
      this.approvals.delete(id);
      resolve({ approved: false, reason });
    }
  }
}

/// Tool-call ids, for the case where the SDK hands one over without an id (it does not,
/// today): a readable, unique fallback beats an empty key in the waiting map.
let toolSeq = 0;

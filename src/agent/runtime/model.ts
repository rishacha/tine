// The webview's `AgentModel`: the SDK's one-method model interface, backed by the
// page's IPC relay.
//
// Implemented here rather than by `@cline/llms` for two reasons (ADR 0081): the
// provider stack would put the key in the webview, and `@cline/llms` cannot even
// be bundled for a browser — its `browser` entry lacks three symbols the SDK
// imports. What crosses the wire is already provider-neutral (`AgentDelta`), so
// this file is the one place that knows both vocabularies: the SDK's, and
// OpenRouter's message shape.

import type {
  AgentMessage,
  AgentMessagePart,
  AgentModel,
  AgentModelEvent,
  AgentModelRequest,
  AgentToolDefinition,
  AgentUsage,
  ProviderErrorClass,
} from "@cline/shared";
import type { AgentDelta, ModelCallBody, StreamEnd, Usage } from "./protocol";
import type { FromWorker, ToWorker } from "./relay";
import { base64Bytes } from "../base64";

/** Where the relay sends requests and takes delivery of frames. */
export interface ModelRelayPort {
  post: (message: FromWorker) => void;
}

/** The parts of a message with one `type`, narrowed. */
export function partsOfType<T extends AgentMessagePart["type"]>(
  parts: readonly AgentMessagePart[],
  type: T,
): Extract<AgentMessagePart, { type: T }>[] {
  return parts.filter(
    (part): part is Extract<AgentMessagePart, { type: T }> => part.type === type,
  );
}

/** OpenRouter's `usage` accounting in the SDK's vocabulary. */
export function toAgentUsage(usage: Usage): Partial<AgentUsage> {
  return {
    inputTokens: usage.promptTokens,
    outputTokens: usage.completionTokens,
    cacheReadTokens: usage.cachedTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
    // Both vocabularies call these reasoning tokens; absent means the model
    // reported none, which is what 0 says too.
    reasoningTokenCount: usage.reasoningTokens,
    ...(usage.cost === undefined ? {} : { totalCost: usage.cost }),
  };
}

/** A tool result as the model will read it. Non-text output is JSON, never
 *  `[object Object]`. */
export function toolOutputText(output: unknown): string {
  if (typeof output === "string") return output;
  try {
    return JSON.stringify(output) ?? String(output);
  } catch {
    return String(output);
  }
}

/** Base64 of bytes, chunked because `String.fromCharCode` on a whole megabyte would
 *  blow the argument limit. Shared with the page's attachment reader (src/agent/base64.ts). */

/**
 * An image part as OpenRouter's `image_url`.
 *
 * The UI hands over a data URL (that is what `FileReader.readAsDataURL` produces),
 * so the common case is "use it as it is". The other shapes exist because the SDK's
 * part type allows them, and a wrong guess here would send the provider a broken
 * image rather than a missing one.
 */
export function imageUrl(part: { image: string | Uint8Array | ArrayBuffer | URL; mediaType?: string }): string {
  if (typeof part.image === "string") {
    return part.image;
  }
  if (part.image instanceof URL) {
    return part.image.toString();
  }
  const bytes = part.image instanceof Uint8Array ? part.image : new Uint8Array(part.image);
  return `data:${part.mediaType ?? "image/png"};base64,${base64Bytes(bytes)}`;
}

/**
 * A file part as text.
 *
 * Inlined rather than uploaded: it works with every model, needs no provider
 * file API, and the marker keeps the model honest about where the file starts and
 * ends (a bare paste would read as the user's own words).
 */
export function fileAsText(part: { path: string; content: string }): string {
  const name = part.path.trim() || "file";
  return `\n\n<file name="${name}">\n${part.content}\n</file>`;
}

/**
 * One SDK message → the provider's shape.
 *
 * Returns an array because OpenRouter wants **one message per tool result**, while
 * one SDK tool message may carry several. Reasoning parts are deliberately
 * dropped: providers reject a transcript that replays thinking, and it is not
 * input the user wrote.
 *
 * A message with an image carries its content as **parts** (OpenRouter accepts a
 * string or an array; a string cannot hold an image), and text stays first, which
 * is the order every vision provider documents.
 */
export function toProviderMessages(message: AgentMessage): unknown[] {
  if (message.role === "tool") {
    return partsOfType(message.content, "tool-result").map((part) => ({
      role: "tool",
      tool_call_id: part.toolCallId,
      content: toolOutputText(part.output),
    }));
  }

  let text = "";
  const media: unknown[] = [];
  for (const part of message.content) {
    if (part.type === "text") text += part.text;
    else if (part.type === "image") {
      media.push({ type: "image_url", image_url: { url: imageUrl(part) } });
    } else if (part.type === "file") text += fileAsText(part);
  }
  const content = media.length === 0 ? text : text ? [{ type: "text", text }, ...media] : media;

  const toolCalls = partsOfType(message.content, "tool-call").map((part) => ({
    id: part.toolCallId,
    type: "function",
    function: {
      name: part.toolName,
      arguments: JSON.stringify(part.input ?? {}),
    },
  }));

  if (toolCalls.length === 0) {
    return [{ role: message.role, content }];
  }
  // An assistant turn that called tools carries both its text and the calls.
  return [{ role: message.role, content, tool_calls: toolCalls }];
}

/** The SDK's tools → OpenRouter's `tools` array. */
function toProviderTools(tools: readonly AgentToolDefinition[]): unknown[] {
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
    },
  }));
}

/** The SDK's request → the body Rust will POST (the model id is added by the
 *  caller, because Rust owns which model a run uses). */
export function toModelCallBody(request: AgentModelRequest): ModelCallBody {
  const messages: unknown[] = [];
  if (request.systemPrompt) {
    messages.push({ role: "system", content: request.systemPrompt });
  }
  for (const message of request.messages) {
    messages.push(...toProviderMessages(message));
  }
  return {
    messages,
    ...(request.tools.length === 0 ? {} : { tools: toProviderTools(request.tools) }),
  };
}

/** The call currently being streamed. */
interface ActiveCall {
  callId: string;
  push: (delta: AgentDelta) => void;
  end: (end: StreamEnd) => void;
}

/** Model calls in this worker, in order, for ids that read well in a log. */
let callSeq = 0;

/**
 * The SDK's model, fed by the page.
 *
 * One call is active at a time — the SDK asks for model turns sequentially — so a
 * frame that arrives with no active call is dropped rather than queued: it can
 * only be a late frame from a call the run has already left behind.
 */
export class ModelRelay {
  private active: ActiveCall | null = null;

  constructor(
    private readonly port: ModelRelayPort,
    private readonly conversationId: string,
    /** The model this conversation's *next* call uses. Mutable, because the panel's
     *  model picker changes it between turns: one conversation can be continued on
     *  another model without losing its transcript. Rust owns the configured default
     *  and re-validates whatever it is handed, so this only carries the choice. */
    private modelId: string,
  ) {}

  /** Choose the model the next call uses. */
  setModel(modelId: string): void {
    this.modelId = modelId;
  }

  /** The object the SDK is configured with. */
  model(): AgentModel {
    return { stream: (request) => this.stream(request) };
  }

  /** Deliver a page→worker frame. `true` when this relay consumed it. */
  deliver(message: ToWorker): boolean {
    if (message.kind === "modelDelta") {
      if (this.active?.callId !== message.callId) return false;
      this.active.push(message.delta);
      return true;
    }
    if (message.kind === "modelEnd") {
      if (this.active?.callId !== message.callId) return false;
      this.active.end(message.end);
      return true;
    }
    return false;
  }

  /** Forget the active call: the run is being cancelled, and its frames stop
   *  here rather than resuming a stream nobody is reading. */
  abandon(): void {
    this.active = null;
  }

  /** The SDK's model call: the entry the runtime uses for every turn, and the one a
   *  compaction uses directly (it is not a turn of the conversation). */
  async *stream(request: AgentModelRequest): AsyncGenerator<AgentModelEvent> {
    if (this.active) {
      throw new Error("the model relay already has an active call");
    }
    const callId = `call-${++callSeq}`;
    const queue: AgentDelta[] = [];
    let wake: (() => void) | null = null;
    let end: StreamEnd | null = null;
    let sawErrorFinish = false;

    this.active = {
      callId,
      push: (delta) => {
        queue.push(delta);
        wake?.();
      },
      end: (result) => {
        end = result;
        wake?.();
      },
    };
    this.port.post({
      kind: "modelCall",
      conversationId: this.conversationId,
      callId,
      call: { ...toModelCallBody(request), model: this.modelId },
    });

    try {
      while (true) {
        while (queue.length > 0) {
          const delta = queue.shift() as AgentDelta;
          if (delta.kind === "text") {
            yield { type: "text-delta", text: delta.text };
          } else if (delta.kind === "reasoning") {
            yield { type: "reasoning-delta", text: delta.text };
          } else if (delta.kind === "toolCall") {
            // `inputText` is a JSON *fragment*: the SDK concatenates them, which
            // is exactly how the provider streams arguments.
            yield {
              type: "tool-call-delta",
              index: delta.index,
              ...(delta.id === undefined ? {} : { toolCallId: delta.id }),
              ...(delta.name === undefined ? {} : { toolName: delta.name }),
              ...(delta.arguments === undefined ? {} : { inputText: delta.arguments }),
            };
          } else if (delta.kind === "usage") {
            yield { type: "usage", usage: toAgentUsage(delta.usage) };
          } else if (delta.kind === "finish") {
            // The terminal `StreamEnd` is authoritative and arrives last, so a
            // finish delta is only interesting when it reports the provider's own
            // error rather than a reason.
            if (delta.reason === "error") sawErrorFinish = true;
          }
        }
        if (end) break;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = null;
      }
    } finally {
      this.active = null;
    }

    const settled = end as StreamEnd;
    if (!settled.ok || sawErrorFinish) {
      const failure = settled.error ?? {
        message: "The provider reported a failed turn",
        class: "unknown" as ProviderErrorClass,
        retryable: true,
      };
      yield {
        type: "finish",
        reason: "error",
        error: failure.message,
        errorClass: failure.class,
        errorRetryable: failure.retryable,
        // Rust logged a classified failure in the flight recorder, so the loop
        // must not report it again; a bare "error" finish was never logged.
        ...(settled.error ? { errorReported: true } : {}),
      };
      return;
    }
    if (settled.usage) {
      // The provider reports usage on the last frame, which the SDK applies as a
      // delta; a repeat of the same numbers changes nothing.
      yield { type: "usage", usage: toAgentUsage(settled.usage) };
    }
    yield { type: "finish", reason: settled.reason ?? "unknown" };
  }
}

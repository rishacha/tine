import { describe, expect, it } from "vitest";
import type { AgentMessage, AgentMessagePart, AgentModelRequest } from "@cline/shared";
import { ModelRelay, toAgentUsage, toModelCallBody, toProviderMessages, toolOutputText } from "./model";
import type { Usage } from "./protocol";
import type { FromWorker } from "./relay";

const MODEL = "openrouter/auto";

/** A representative OpenRouter usage object, as Rust normalizes it. */
const USAGE: Usage = {
  promptTokens: 194,
  completionTokens: 2,
  totalTokens: 196,
  cachedTokens: 11,
  cacheWriteTokens: 100,
  reasoningTokens: 7,
  cost: 0.95,
  isByok: false,
};

function message(role: AgentMessage["role"], content: AgentMessagePart[]): AgentMessage {
  return { id: `m-${role}`, role, content, createdAt: 0 };
}

function request(messages: AgentMessage[], systemPrompt?: string): AgentModelRequest {
  return {
    messages,
    tools: [],
    ...(systemPrompt === undefined ? {} : { systemPrompt }),
  };
}

describe("the provider message shape", () => {
  it("sends plain text as one message per SDK message", () => {
    const sent = toProviderMessages(message("user", [{ type: "text", text: "hello" }]));
    expect(sent).toEqual([{ role: "user", content: "hello" }]);
  });

  it("carries an assistant turn's text and its tool calls together", () => {
    const sent = toProviderMessages(
      message("assistant", [
        { type: "text", text: "reading the page" },
        {
          type: "tool-call",
          toolCallId: "call_1",
          toolName: "read_page",
          input: { name: "Agent/Rules" },
        },
      ]),
    );
    expect(sent).toEqual([
      {
        role: "assistant",
        content: "reading the page",
        tool_calls: [
          {
            id: "call_1",
            type: "function",
            function: { name: "read_page", arguments: '{"name":"Agent/Rules"}' },
          },
        ],
      },
    ]);
  });

  it("expands one SDK tool message into one provider message per tool result", () => {
    // OpenRouter wants exactly one `role: tool` message per tool_call_id, while an
    // SDK tool message may hold several results.
    const sent = toProviderMessages(
      message("tool", [
        { type: "tool-result", toolCallId: "call_1", toolName: "read_page", output: { text: "a" } },
        { type: "tool-result", toolCallId: "call_2", toolName: "read_page", output: "b" },
      ]),
    );
    expect(sent).toEqual([
      { role: "tool", tool_call_id: "call_1", content: '{"text":"a"}' },
      { role: "tool", tool_call_id: "call_2", content: "b" },
    ]);
  });

  it("drops reasoning from the transcript the model is asked to continue", () => {
    const sent = toProviderMessages(
      message("assistant", [
        { type: "reasoning", text: "thinking hard" },
        { type: "text", text: "answer" },
      ]),
    );
    expect(sent).toEqual([{ role: "assistant", content: "answer" }]);
  });

  it("renders non-text tool output as JSON, never as an object string", () => {
    expect(toolOutputText("already text")).toBe("already text");
    expect(toolOutputText({ kind: "page", rev: 7 })).toBe('{"kind":"page","rev":7}');
    expect(toolOutputText(null)).toBe("null");
    // JSON.stringify throws on a BigInt; String() is the honest fallback.
    expect(toolOutputText(10n)).toBe("10");
  });
});

describe("the model call body", () => {
  it("puts the system prompt first and the conversation after it", () => {
    const body = toModelCallBody(
      request([message("user", [{ type: "text", text: "hi" }])], "be terse"),
    );
    expect(body.messages).toEqual([
      { role: "system", content: "be terse" },
      { role: "user", content: "hi" },
    ]);
    expect(body.tools).toBeUndefined();
  });

  it("sends tools as function schemas, and no tools key when there are none", () => {
    const withTools = toModelCallBody({
      messages: [],
      tools: [
        {
          name: "read_page",
          description: "Read a page",
          inputSchema: { type: "object", properties: { name: { type: "string" } } },
        },
      ],
    });
    expect(withTools.tools).toEqual([
      {
        type: "function",
        function: {
          name: "read_page",
          description: "Read a page",
          parameters: { type: "object", properties: { name: { type: "string" } } },
        },
      },
    ]);
    expect(toModelCallBody(request([])).tools).toBeUndefined();
  });
});

describe("usage in the SDK's vocabulary", () => {
  it("maps every field, including the cache reads the meter shows", () => {
    expect(toAgentUsage(USAGE)).toEqual({
      inputTokens: 194,
      outputTokens: 2,
      cacheReadTokens: 11,
      cacheWriteTokens: 100,
      reasoningTokenCount: 7,
      totalCost: 0.95,
    });
  });

  it("omits cost when the provider reported none, rather than inventing zero", () => {
    expect(toAgentUsage({ ...USAGE, cost: undefined })).not.toHaveProperty("totalCost");
  });
});

describe("the relay", () => {
  function relay() {
    const posted: FromWorker[] = [];
    const subject = new ModelRelay({ post: (message) => posted.push(message) }, "run-1", MODEL);
    return { posted, subject };
  }

  function callIdOf(posted: FromWorker[]): string {
    const call = posted.find((message) => message.kind === "modelCall");
    if (!call || call.kind !== "modelCall") throw new Error("no model call was posted");
    return call.callId;
  }

  it("asks for the call with the configured model, then streams text, usage and end", async () => {
    const { posted, subject } = relay();
    const iterator = subject.model().stream(
      request([message("user", [{ type: "text", text: "hi" }])], "sys"),
    ) as unknown as AsyncGenerator<unknown>;

    // The loop posts its model call, then waits for the first frame. One turn of
    // the microtask queue is enough for the generator to reach that wait.
    const first = iterator.next();
    await Promise.resolve();
    expect(posted.find((message) => message.kind === "modelCall")).toMatchObject({
      kind: "modelCall",
      conversationId: "run-1",
      call: {
        model: MODEL,
        messages: [
          { role: "system", content: "sys" },
          { role: "user", content: "hi" },
        ],
      },
    });

    const callId = callIdOf(posted);
    subject.deliver({
      kind: "modelDelta",
      conversationId: "run-1",
      callId,
      delta: { kind: "text", text: "Hel" },
    });
    expect((await first).value).toEqual({ type: "text-delta", text: "Hel" });

    const second = iterator.next();
    subject.deliver({
      kind: "modelDelta",
      conversationId: "run-1",
      callId,
      delta: { kind: "usage", usage: { ...USAGE, cost: undefined } },
    });
    expect((await second).value).toEqual({
      type: "usage",
      usage: {
        inputTokens: 194,
        outputTokens: 2,
        cacheReadTokens: 11,
        cacheWriteTokens: 100,
        reasoningTokenCount: 7,
      },
    });

    const third = iterator.next();
    subject.deliver({
      kind: "modelEnd",
      conversationId: "run-1",
      callId,
      end: { ok: true, reason: "stop" },
    });
    expect((await third).value).toEqual({ type: "finish", reason: "stop" });
    expect((await iterator.next()).done).toBe(true);
  });

  it("reports a failure as the SDK's error finish, marked as already logged", async () => {
    const { posted, subject } = relay();
    const iterator = subject.model().stream(request([])) as unknown as AsyncGenerator<unknown>;

    // No frames at all before the failure, so the first event *is* the finish.
    const first = iterator.next();
    await Promise.resolve();
    const callId = callIdOf(posted);
    subject.deliver({
      kind: "modelEnd",
      conversationId: "run-1",
      callId,
      end: {
        ok: false,
        reason: "error",
        error: { message: "Provider returned error", class: "unknown", retryable: true },
      },
    });

    expect((await first).value).toEqual({
      type: "finish",
      reason: "error",
      error: "Provider returned error",
      errorClass: "unknown",
      errorRetryable: true,
      // Rust already wrote this failure to the flight recorder, so the loop must
      // not report it a second time.
      errorReported: true,
    });
  });

  it("ignores frames belonging to a call it is not streaming", () => {
    const { subject } = relay();
    expect(
      subject.deliver({
        kind: "modelDelta",
        conversationId: "run-1",
        callId: "someone-else",
        delta: { kind: "text", text: "x" },
      }),
    ).toBe(false);
    expect(subject.deliver({ kind: "abort", conversationId: "run-1" })).toBe(false);
  });
});

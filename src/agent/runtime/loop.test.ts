import { describe, expect, it, vi } from "vitest";
import type { AgentRuntimeEvent } from "@cline/shared";
import { Run, systemPrompt, transcriptText, trimEvent, userMessage } from "./loop";
import type { AgentDelta, StreamEnd } from "./protocol";
import type { FromWorker, WireAttachment } from "./relay";
import { COMPACT_DELTA } from "./relay";

const CONVERSATION = "conv-1";
const MODEL = "openrouter/auto";

function calls(posted: FromWorker[]): Extract<FromWorker, { kind: "modelCall" }>[] {
  return posted.filter(
    (message): message is Extract<FromWorker, { kind: "modelCall" }> => message.kind === "modelCall",
  );
}

function newRun(posted: FromWorker[]): Run {
  return new Run({
    conversationId: CONVERSATION,
    model: MODEL,
    post: (message) => posted.push(message),
  });
}

/** What the page would do with a model call: deliver frames, then the end. */
function answer(run: Run, callId: string, deltas: AgentDelta[], end: StreamEnd): void {
  for (const delta of deltas) {
    run.deliver({ kind: "modelDelta", conversationId: CONVERSATION, callId, delta });
  }
  run.deliver({ kind: "modelEnd", conversationId: CONVERSATION, callId, end });
}

/** Wait until the loop has asked for its nth model call. */
async function asked(
  posted: FromWorker[],
  nth = 1,
): Promise<Extract<FromWorker, { kind: "modelCall" }>> {
  await vi.waitFor(() => expect(calls(posted).length).toBeGreaterThanOrEqual(nth));
  return calls(posted)[nth - 1];
}

function sentMessages(posted: FromWorker[], nth = 1): Array<{ role: string; content?: unknown }> {
  return calls(posted)[nth - 1].call.messages as Array<{ role: string; content?: unknown }>;
}

describe("a run through the real SDK loop", () => {
  it("asks with the system prompt and the task, then completes on the answer", async () => {
    const posted: FromWorker[] = [];
    const run = newRun(posted);
    const finished = run.start("summarise my notes", { mode: "act" });
    const call = await asked(posted);

    // The task is the last message after the system prompt, and the read tools are
    // advertised by name (a tool the provider cannot see is a call the model cannot make).
    expect(call.call.model).toBe(MODEL);
    const messages = sentMessages(posted);
    expect(messages[0].role).toBe("system");
    expect(messages.at(-1)).toMatchObject({ role: "user", content: "summarise my notes" });
    const tools = (call.call.tools ?? []) as Array<{ function: { name: string } }>;
    expect(tools.map((tool) => tool.function.name)).toContain("read_page");

    answer(run, call.callId, [{ kind: "text", text: "You have two notes." }], {
      ok: true,
      reason: "stop",
    });
    await finished;

    expect(posted).toContainEqual({
      kind: "event",
      conversationId: CONVERSATION,
      event: { type: "assistant-text-delta", text: "You have two notes." },
    });
    expect(posted.find((message) => message.kind === "done")).toMatchObject({
      kind: "done",
      conversationId: CONVERSATION,
      status: "completed",
      outputText: "You have two notes.",
    });
  });

  it("remembers the earlier turns of the conversation", async () => {
    // The difference between a chat and a series of unrelated questions: the
    // runtime's transcript is the conversation's memory, and one Run serves every
    // later turn of it.
    const posted: FromWorker[] = [];
    const run = newRun(posted);

    const first = run.start("what is a block?", { mode: "act" });
    const call1 = await asked(posted, 1);
    answer(run, call1.callId, [{ kind: "text", text: "The unit of the outline." }], {
      ok: true,
      reason: "stop",
    });
    await first;

    const second = run.start("and a page?", { mode: "act" });
    await asked(posted, 2);
    const messages = sentMessages(posted, 2);
    expect(messages.map((message) => message.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(messages[1].content).toBe("what is a block?");
    expect(messages[2].content).toBe("The unit of the outline.");
    expect(messages[3].content).toBe("and a page?");

    answer(run, calls(posted)[1].callId, [{ kind: "text", text: "A named block." }], {
      ok: true,
      reason: "stop",
    });
    await second;
  });

  it("applies a mode change to the next turn and keeps the transcript", async () => {
    const posted: FromWorker[] = [];
    const run = newRun(posted);

    const first = run.start("tidy this up", { mode: "act" });
    const call1 = await asked(posted, 1);
    const actPrompt = sentMessages(posted, 1)[0].content;
    answer(run, call1.callId, [{ kind: "text", text: "Done." }], { ok: true, reason: "stop" });
    await first;

    const second = run.start("what would you change?", { mode: "plan" });
    await asked(posted, 2);
    const messages = sentMessages(posted, 2);
    expect(messages[0].content).toBe(systemPrompt("plan"));
    expect(messages[0].content).not.toBe(actPrompt);
    // The earlier exchange is still there: planning continues the same conversation.
    expect(messages.map((message) => message.role)).toEqual(["system", "user", "assistant", "user"]);

    answer(run, calls(posted)[1].callId, [{ kind: "text", text: "Nothing; it is tidy." }], {
      ok: true,
      reason: "stop",
    });
    await second;
  });

  it("carries an attached image and file into the request", async () => {
    const posted: FromWorker[] = [];
    const run = newRun(posted);
    const attachments: WireAttachment[] = [
      {
        name: "shot.png",
        kind: "image",
        mediaType: "image/png",
        data: "data:image/png;base64,AAA",
      },
      { name: "notes.md", kind: "text", mediaType: "text/markdown", data: "# Notes" },
    ];
    const finished = run.start("what is this?", { mode: "act", attachments });

    const call = await asked(posted);
    const last = sentMessages(posted).at(-1) as {
      role: string;
      content: Array<Record<string, unknown>>;
    };
    expect(last.role).toBe("user");
    // Text first, then the media: the order vision providers document. The text file
    // is inlined into that text, marker and all, so the model knows where it starts.
    expect(String(last.content[0].text)).toContain("what is this?");
    expect(String(last.content[0].text)).toContain('<file name="notes.md">');
    expect(last.content[1]).toMatchObject({
      type: "image_url",
      image_url: { url: "data:image/png;base64,AAA" },
    });

    answer(run, call.callId, [{ kind: "text", text: "A screenshot." }], {
      ok: true,
      reason: "stop",
    });
    await finished;
  });

  it("fails the run on a permanent provider error instead of retrying it", async () => {
    const posted: FromWorker[] = [];
    const run = newRun(posted);
    const finished = run.start("hello", { mode: "act" });
    const call = await asked(posted);

    // `auth` is never retryable (the SDK would otherwise re-issue the request with
    // backoff, which no key can fix).
    answer(run, call.callId, [], {
      ok: false,
      reason: "error",
      error: { message: "No auth credentials found", class: "auth", retryable: false },
    });
    await finished;

    expect(
      posted.find((message) => message.kind === "event" && message.event.type === "run-failed"),
    ).toMatchObject({ event: { type: "run-failed", error: "No auth credentials found" } });
    expect(posted.find((message) => message.kind === "done")).toMatchObject({ status: "failed" });
    // The failure is reported once, not re-issued: one model call, not two.
    expect(calls(posted)).toHaveLength(1);
  });

  it("summarises the conversation and continues from the summary", async () => {
    const posted: FromWorker[] = [];
    const run = newRun(posted);
    const turn = run.start("first question", { mode: "act" });
    const call1 = await asked(posted, 1);
    answer(run, call1.callId, [{ kind: "text", text: "first answer" }], {
      ok: true,
      reason: "stop",
    });
    await turn;

    const compacting = run.compact();
    const call2 = await asked(posted, 2);
    // The summariser is asked with the transcript as one user message, so the model
    // sees the whole conversation it is summarising.
    expect(sentMessages(posted, 2)[0].role).toBe("system");
    expect(String(sentMessages(posted, 2)[1].content)).toContain("user: first question");
    expect(String(sentMessages(posted, 2)[1].content)).toContain("assistant: first answer");
    answer(run, call2.callId, [{ kind: "text", text: "SUMMARY" }], { ok: true, reason: "stop" });
    await compacting;

    // The summary streams to the panel as it arrives, and the result is announced.
    expect(posted).toContainEqual({
      kind: "event",
      conversationId: CONVERSATION,
      event: { type: COMPACT_DELTA, text: "SUMMARY" },
    });
    expect(posted.find((message) => message.kind === "compacted")).toMatchObject({
      kind: "compacted",
      conversationId: CONVERSATION,
      summary: "SUMMARY",
    });

    // The next turn continues from the summary: the transcript was replaced, and the
    // turns the summary stands for are gone.
    const next = run.start("second question", { mode: "act" });
    await asked(posted, 3);
    const messages = sentMessages(posted, 3);
    expect(messages.map((message) => message.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(String(messages[1].content)).toContain("summary of our conversation");
    expect(String(messages[1].content)).toContain("SUMMARY");
    expect(messages.map((message) => String(message.content))).not.toContain("first answer");
    answer(run, calls(posted)[2].callId, [{ kind: "text", text: "ok" }], {
      ok: true,
      reason: "stop",
    });
    await next;
  });

  it("leaves the transcript alone when a compaction fails", async () => {
    // Losing a conversation to a failed compaction would be the worst possible
    // outcome of a feature meant to protect context.
    const posted: FromWorker[] = [];
    const run = newRun(posted);
    const turn = run.start("first question", { mode: "act" });
    const call1 = await asked(posted, 1);
    answer(run, call1.callId, [{ kind: "text", text: "first answer" }], {
      ok: true,
      reason: "stop",
    });
    await turn;

    const failed = run.compact();
    const call2 = await asked(posted, 2);
    answer(run, call2.callId, [], {
      ok: false,
      reason: "error",
      error: { message: "no credits", class: "unknown", retryable: false },
    });
    await failed;

    expect(posted.find((message) => message.kind === "failed")).toMatchObject({
      message: "no credits",
    });
    expect(posted.some((message) => message.kind === "compacted")).toBe(false);

    const next = run.start("second question", { mode: "act" });
    await asked(posted, 3);
    const texts = sentMessages(posted, 3).map((message) => String(message.content));
    expect(texts).toContain("first question");
    expect(texts).toContain("first answer");
    answer(run, calls(posted)[2].callId, [{ kind: "text", text: "ok" }], {
      ok: true,
      reason: "stop",
    });
    await next;
  });

  it("says there is nothing to compact rather than asking a model", async () => {
    const posted: FromWorker[] = [];
    const run = newRun(posted);
    await run.compact();
    expect(posted).toContainEqual({
      kind: "compacted",
      conversationId: CONVERSATION,
      summary: "",
    });
    expect(calls(posted)).toHaveLength(0);
  });
});

describe("a tool call the loop relays to the page", () => {
  /** The tool call the loop asked the page to make, once one appears. */
  async function relayed(posted: FromWorker[]): Promise<Extract<FromWorker, { kind: "toolCall" }>> {
    await vi.waitFor(() =>
      expect(posted.some((message) => message.kind === "toolCall")).toBe(true),
    );
    return posted.find(
      (message): message is Extract<FromWorker, { kind: "toolCall" }> => message.kind === "toolCall",
    ) as Extract<FromWorker, { kind: "toolCall" }>;
  }

  it("reads a page through the page, then lets the model answer from it", async () => {
    const posted: FromWorker[] = [];
    const run = newRun(posted);
    const finished = run.start("what is on the Notes page?", { mode: "act" });
    const call1 = await asked(posted, 1);

    // The model asks for the page. The worker holds no graph, so the call must come
    // out as a frame the page can answer.
    answer(
      run,
      call1.callId,
      [
        {
          kind: "toolCall",
          index: 0,
          id: "call_page",
          name: "read_page",
          arguments: '{"name":"Notes"}',
        },
      ],
      { ok: true, reason: "tool-calls" },
    );

    const tool = await relayed(posted);
    expect(tool.verb).toBe("page.show");
    // The model's arguments reach the verb unchanged, and the conversation's mode
    // travels with them (it is what Rust enforces Plan with).
    expect(tool.args).toEqual({ name: "Notes" });
    expect(tool.mode).toBe("act");

    // The page answers with the graph's text.
    run.deliver({
      kind: "toolResult",
      conversationId: CONVERSATION,
      toolCallId: tool.toolCallId,
      ok: true,
      output: "# Notes\n- the page's text",
    });

    // The transcript the model is asked with now carries the call and its result, so
    // the answer is grounded in what was read.
    const call2 = await asked(posted, 2);
    const sent = sentMessages(posted, 2);
    expect(sent.some((message) => message.role === "tool")).toBe(true);
    expect(JSON.stringify(sent)).toContain("the page's text");
    expect(JSON.stringify(sent)).toContain("read_page");

    answer(run, call2.callId, [{ kind: "text", text: "It says hello." }], {
      ok: true,
      reason: "stop",
    });
    await finished;

    // Both ends of the call are reported to the panel, so the read is visible.
    expect(posted).toContainEqual({
      kind: "event",
      conversationId: CONVERSATION,
      event: { type: "tool-started", toolName: "read_page", toolCallId: tool.toolCallId },
    });
    expect(posted).toContainEqual({
      kind: "event",
      conversationId: CONVERSATION,
      event: {
        type: "tool-finished",
        toolName: "read_page",
        toolCallId: tool.toolCallId,
        isError: false,
      },
    });
    expect(posted.find((message) => message.kind === "done")).toMatchObject({
      status: "completed",
      outputText: "It says hello.",
    });
  });

  it("hands the model a refusal as a tool error, and it still answers", async () => {
    const posted: FromWorker[] = [];
    const run = newRun(posted);
    const finished = run.start("delete the Notes page", { mode: "plan" });
    const call1 = await asked(posted, 1);
    answer(
      run,
      call1.callId,
      [
        {
          kind: "toolCall",
          index: 0,
          id: "call_delete",
          name: "read_page",
          arguments: '{"name":"Notes"}',
        },
      ],
      { ok: true, reason: "tool-calls" },
    );

    const tool = await relayed(posted);
    // Plan travels with the call: this is the frame Rust refuses a write with.
    expect(tool.mode).toBe("plan");
    run.deliver({
      kind: "toolResult",
      conversationId: CONVERSATION,
      toolCallId: tool.toolCallId,
      ok: false,
      output: "`page.delete` changes the graph, and this conversation is in Plan mode.",
      reason: "plan-is-read-only",
    });

    // The run does not fail: the refusal is the tool's answer, and the model is asked
    // again so it can tell the user instead of implying the change was made.
    const call2 = await asked(posted, 2);
    const sent = sentMessages(posted, 2);
    expect(JSON.stringify(sent)).toContain("changes the graph");
    const failed = posted.find(
      (message) =>
        message.kind === "event" &&
        message.event.type === "tool-finished" &&
        message.event.isError === true,
    );
    expect(failed).toMatchObject({
      event: {
        toolName: "read_page",
        // Both halves reach the panel: the reason it labels the row with, and the
        // sentence the model was handed.
        reason: "plan-is-read-only",
        error: expect.stringContaining("Plan mode"),
      },
    });

    answer(run, call2.callId, [{ kind: "text", text: "I cannot change anything in Plan mode." }], {
      ok: true,
      reason: "stop",
    });
    await finished;
    expect(posted.find((message) => message.kind === "done")).toMatchObject({
      status: "completed",
    });
  });

  it("drops a result for a call the run is no longer waiting on", async () => {
    // A read that lands after the run ended has nothing to settle: the entry is gone,
    // and the late frame must not resolve a later call that reused the id.
    const posted: FromWorker[] = [];
    const run = newRun(posted);
    expect(
      run.deliver({
        kind: "toolResult",
        conversationId: CONVERSATION,
        toolCallId: "call-long-gone",
        ok: true,
        output: "too late",
      }),
    ).toBe(false);
  });
});

describe("the mode's instruction", () => {
  it("tells Act to carry the work out and Plan that it is read-only", () => {
    const act = systemPrompt("act");
    const plan = systemPrompt("plan");
    expect(act).toContain("Act mode");
    expect(plan).toContain("Plan mode");
    expect(plan).toContain("never claim to have changed anything");
    // Both keep the shared ground rules.
    expect(act).toContain("never invent a page or block");
    expect(plan).toContain("never invent a page or block");
    expect(act).not.toBe(plan);
  });
});

describe("a message the SDK will carry", () => {
  it("stays a plain string when nothing is attached", () => {
    // The common case: a bare prompt keeps the transcript (and the request) minimal.
    expect(userMessage("hello")).toBe("hello");
    expect(userMessage("hello", [])).toBe("hello");
  });

  it("becomes parts, with the attachment after the text", () => {
    const message = userMessage("look", [
      { name: "shot.png", kind: "image", mediaType: "image/png", data: "data:image/png;base64,AA" },
      { name: "a.md", kind: "text", mediaType: "text/markdown", data: "# A" },
    ]);
    expect(typeof message).not.toBe("string");
    if (typeof message === "string") return;
    expect(message.role).toBe("user");
    expect(message.content[0]).toEqual({ type: "text", text: "look" });
    expect(message.content[1]).toMatchObject({ type: "image", mediaType: "image/png" });
    expect(message.content[2]).toMatchObject({ type: "file", path: "a.md", content: "# A" });
  });

  it("sends only the attachment when there is no text", () => {
    const message = userMessage("   ", [
      { name: "shot.png", kind: "image", mediaType: "image/png", data: "data:image/png;base64,AA" },
    ]);
    if (typeof message === "string") throw new Error("expected parts");
    expect(message.content).toHaveLength(1);
    expect(message.content[0].type).toBe("image");
  });
});

describe("the transcript a compaction summarises", () => {
  it("names each turn by role and never inlines an image", () => {
    const text = transcriptText([
      {
        id: "m1",
        role: "user",
        createdAt: 0,
        content: [
          { type: "text", text: "look at this" },
          { type: "image", image: "data:image/png;base64,AAAA" },
        ],
      },
      { id: "m2", role: "assistant", createdAt: 0, content: [{ type: "text", text: "A chart." }] },
      {
        id: "m3",
        role: "tool",
        createdAt: 0,
        content: [{ type: "tool-result", toolCallId: "c", toolName: "read", output: "ignored" }],
      },
    ]);
    expect(text).toContain("user: look at this[an image was attached]");
    expect(text).toContain("assistant: A chart.");
    // Tool results are not turns the user took part in, and a data URL would cost more
    // context than the conversation it is meant to save.
    expect(text).not.toContain("base64");
    expect(text).not.toContain("ignored");
  });
});

describe("trimming a runtime event for the page", () => {
  it("keeps the text and drops the transcript snapshot", () => {
    const event = {
      type: "assistant-text-delta",
      text: "hi",
      iteration: 1,
      snapshot: { messages: [{ huge: true }] },
    } as unknown as AgentRuntimeEvent;
    expect(trimEvent(event)).toEqual({ type: "assistant-text-delta", text: "hi" });
  });

  it("names the tool result a finished call produced, errors and all", () => {
    const event = {
      type: "tool-finished",
      iteration: 2,
      message: {
        content: [
          { type: "tool-result", toolCallId: "call_1", toolName: "read_page", output: "ok" },
        ],
      },
    } as unknown as AgentRuntimeEvent;
    expect(trimEvent(event)).toMatchObject({
      type: "tool-finished",
      toolName: "read_page",
      isError: false,
    });
  });

  it("stringifies a failure and keeps bare kinds as themselves", () => {
    const failed = {
      type: "run-failed",
      error: new Error("boom"),
    } as unknown as AgentRuntimeEvent;
    // The user reads the message, not "Error: boom" (String(error) adds the name).
    expect(trimEvent(failed)).toEqual({ type: "run-failed", error: "boom" });
    const started = { type: "run-started" } as unknown as AgentRuntimeEvent;
    expect(trimEvent(started)).toEqual({ type: "run-started" });
  });
});

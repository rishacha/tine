//! Wire types between the webview agent and the model proxy.
//!
//! Two shapes cross IPC, and neither is a raw provider frame:
//!
//! * the **request** ([`ModelRequest`]) — the model id, OpenRouter-shaped
//!   `messages`/`tools` the webview adapter built from the SDK's
//!   `AgentMessage`s, and the generation parameters. The adapter owns the
//!   SDK↔provider *message* mapping because it is the only layer that knows
//!   `@cline/agents`' types; this side owns the HTTP call, the key, the budgets
//!   and the stream.
//! * the **deltas** ([`AgentDelta`], [`StreamEnd`]) — one normalized frame per
//!   SSE event. The webview maps these onto the SDK's `AgentModelEvent`s, so
//!   provider-specific names (`prompt_tokens`, `cached_tokens`, `cost`, …) are
//!   spelled once, here, and never leak into the loop.
//!
//! Nothing here decides policy: this module builds one request body, normalizes
//! one provider's stream, and classifies failures into the three classes the SDK
//! understands (`auth`, `context_window_exceeded`, `unknown`).

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The only inference endpoint Tine calls. Reached from Rust, never the webview
/// (ADR 0081): the webview holds no key and runs no provider code.
pub(crate) const CHAT_COMPLETIONS_URL: &str = "https://openrouter.ai/api/v1/chat/completions";

/// The app's own attribution string for openrouter.ai. Tine deliberately sends
/// no `HTTP-Referer`: it is a desktop app, not a website claiming a URL.
pub(crate) const APP_TITLE: &str = "Tine";

/// One model call, as the webview adapter hands it over.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ModelRequest {
    pub(crate) model: String,
    /// OpenRouter-shaped messages (`{role, content}`, assistant `tool_calls`,
    /// `role: "tool"` results) built from the SDK's transcript.
    pub(crate) messages: Vec<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) tools: Option<Vec<Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) tool_choice: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) max_tokens: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) temperature: Option<f32>,
    /// OpenRouter routing hints (provider order, only-allow, …). Passed through
    /// untouched; nothing needs it before the model picker exists.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) provider: Option<Value>,
}

impl ModelRequest {
    /// The Chat Completions body. `stream_options.include_usage` is deliberately
    /// absent: OpenRouter documents it as deprecated and a no-op, because usage
    /// is always included (see `.plans/agent/01-sdk-findings.md`).
    pub(crate) fn body(&self) -> Value {
        let mut body = json!({
            "model": self.model,
            "messages": self.messages,
            "stream": true,
        });
        if let Some(tools) = &self.tools {
            if !tools.is_empty() {
                body["tools"] = json!(tools);
            }
        }
        if let Some(choice) = &self.tool_choice {
            body["tool_choice"] = choice.clone();
        }
        if let Some(max_tokens) = self.max_tokens {
            body["max_tokens"] = json!(max_tokens);
        }
        if let Some(temperature) = self.temperature {
            body["temperature"] = json!(temperature);
        }
        if let Some(provider) = &self.provider {
            body["provider"] = provider.clone();
        }
        body
    }
}

/// Why the model stopped, in the SDK's vocabulary.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum FinishReason {
    Stop,
    ToolCalls,
    /// The provider's output-token limit. OpenRouter reports token-limit errors
    /// as `finish_reason: "length"` rather than as an error.
    MaxTokens,
    ContentFilter,
    Error,
    Unknown,
}

impl FinishReason {
    /// Map the provider's `finish_reason` (or its absence) onto the SDK's set.
    /// Anything unrecognized stays `Unknown`, which the SDK treats as "may be
    /// truncated" rather than as success.
    pub(crate) fn from_native(native: Option<&str>) -> Self {
        match native {
            Some("stop") => Self::Stop,
            Some("tool_calls") => Self::ToolCalls,
            Some("length") => Self::MaxTokens,
            Some("content_filter") => Self::ContentFilter,
            Some("error") => Self::Error,
            _ => Self::Unknown,
        }
    }
}

/// OpenRouter's per-request accounting, normalized onto the SDK's `AgentUsage`.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Usage {
    pub(crate) prompt_tokens: u64,
    pub(crate) completion_tokens: u64,
    pub(crate) total_tokens: u64,
    /// Tokens read *from* the provider's cache.
    pub(crate) cached_tokens: u64,
    /// Tokens written *to* an explicit cache (only models that price cache
    /// writes report it).
    pub(crate) cache_write_tokens: u64,
    /// Hidden reasoning tokens, when the model reports them.
    pub(crate) reasoning_tokens: u64,
    /// Credits OpenRouter charged for the call, from its own accounting. Shown
    /// as the task's cost; absent when the provider reports none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) cost: Option<f64>,
    /// A bring-your-own-key request: the cost is the upstream provider's, not
    /// OpenRouter's.
    pub(crate) is_byok: bool,
}

impl Usage {
    /// Read a usage object, tolerating the Responses-API field names too so the
    /// parser survives an endpoint switch. Returns `None` for a frame without a
    /// usage object.
    pub(crate) fn from_value(value: &Value) -> Option<Self> {
        if !value.is_object() {
            return None;
        }
        let count = |path: &[&str]| -> u64 {
            path.iter()
                .try_fold(value, |node, key| node.get(*key))
                .and_then(Value::as_u64)
                .unwrap_or(0)
        };
        Some(Self {
            prompt_tokens: count(&["prompt_tokens"]).max(count(&["input_tokens"])),
            completion_tokens: count(&["completion_tokens"]).max(count(&["output_tokens"])),
            total_tokens: count(&["total_tokens"]),
            cached_tokens: count(&["prompt_tokens_details", "cached_tokens"])
                .max(count(&["input_tokens_details", "cached_tokens"])),
            cache_write_tokens: count(&["prompt_tokens_details", "cache_write_tokens"])
                .max(count(&["input_tokens_details", "cache_write_tokens"])),
            reasoning_tokens: count(&["completion_tokens_details", "reasoning_tokens"])
                .max(count(&["output_tokens_details", "reasoning_tokens"])),
            cost: value
                .get("cost")
                .and_then(Value::as_f64)
                .filter(|cost| cost.is_finite()),
            is_byok: value
                .get("is_byok")
                .and_then(Value::as_bool)
                .unwrap_or(false),
        })
    }
}

/// One normalized frame. Field names match the adapter's TypeScript mirror
/// (`src/agent/runtime/protocol.ts`).
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum AgentDelta {
    /// Visible assistant text.
    Text {
        text: String,
    },
    /// Reasoning/thinking text, streamed before or beside the answer.
    Reasoning {
        text: String,
    },
    /// A tool call the loop should execute. `index` names the slot while the
    /// arguments stream as fragments; `id` and `name` usually arrive on the
    /// first fragment but the provider may send them later, so both stay
    /// optional at every position.
    ToolCall {
        index: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        name: Option<String>,
        /// A JSON fragment, concatenated by the adapter into one document.
        #[serde(skip_serializing_if = "Option::is_none")]
        arguments: Option<String>,
    },
    Usage(Usage),
    /// The provider's own finish reason for this turn.
    Finish {
        reason: FinishReason,
        /// OpenRouter's `native_finish_reason`, kept for diagnostics only.
        #[serde(skip_serializing_if = "Option::is_none")]
        native: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        request_id: Option<String>,
    },
}

/// A failed call, shaped for the SDK's `finish` event fields.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StreamError {
    pub(crate) message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) code: Option<i64>,
    /// `auth` | `context_window_exceeded` | `unknown` — the SDK's
    /// `ProviderErrorClass`.
    pub(crate) class: &'static str,
    /// Whether re-issuing the same request could plausibly succeed.
    pub(crate) retryable: bool,
    /// The HTTP status, for a failure before the stream opened.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) status: Option<u16>,
}

/// How a stream ended. `ok: false` carries the reason for the SDK's error path.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StreamEnd {
    pub(crate) ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) reason: Option<FinishReason>,
    /// The last usage object seen, when the provider reported one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) usage: Option<Usage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error: Option<StreamError>,
}

impl StreamEnd {
    pub(crate) fn done(reason: FinishReason, usage: Option<Usage>) -> Self {
        Self {
            ok: true,
            reason: Some(reason),
            usage,
            error: None,
        }
    }

    pub(crate) fn failed(error: StreamError) -> Self {
        Self {
            ok: false,
            reason: Some(FinishReason::Error),
            usage: None,
            error: Some(error),
        }
    }
}

/// Classify a failure into the SDK's three classes plus a retry decision.
///
/// The evidence available differs by failure site, so the caller supplies what
/// it has: an HTTP status for a pre-stream refusal, OpenRouter's `code` when it
/// reported one, and always the message. Credentials are checked before the
/// context window because the loop must not retry either, but only `auth` sends
/// the user to their key settings.
pub(crate) fn classify_error(
    status: Option<u16>,
    code: Option<i64>,
    message: &str,
) -> (&'static str, bool) {
    let effective_status = status.or_else(|| code.and_then(|code| u16::try_from(code).ok()));
    let lowered = message.to_ascii_lowercase();
    let mentions = |needles: &[&str]| needles.iter().any(|needle| lowered.contains(needle));

    let auth = matches!(effective_status, Some(401 | 403))
        || mentions(&[
            "invalid api key",
            "unauthorized",
            "no auth credentials",
            "authentication",
        ]);
    let context_window = mentions(&[
        "context length",
        "context_length",
        "context window",
        "too many tokens",
        "maximum context",
    ]);
    let class = if auth {
        "auth"
    } else if context_window {
        "context_window_exceeded"
    } else {
        "unknown"
    };
    // A retry cannot fix credentials, a malformed request, or an overflowing
    // prompt. Everything else — 408/409/429/5xx, timeouts, connection resets and
    // OpenRouter's generic "Provider returned error" — can.
    let retryable = !auth
        && !context_window
        && match effective_status {
            Some(400 | 402 | 404 | 422) => false,
            Some(408 | 409 | 425 | 429) => true,
            Some(status) => status >= 500,
            None => mentions(&[
                "timeout",
                "timed out",
                "rate limit",
                "provider returned error",
                "overloaded",
                "temporarily unavailable",
                "connection reset",
                "socket hang up",
            ]),
        };
    (class, retryable)
}

/// Read the documented `{error: {code, message, metadata?}}` envelope. Accepts a
/// bare string too, because a provider may forward one.
pub(crate) fn read_error(value: &Value, status: Option<u16>) -> Option<StreamError> {
    let error = value.get("error")?;
    let message = error
        .get("message")
        .and_then(Value::as_str)
        .or_else(|| error.as_str())
        .unwrap_or("OpenRouter reported an error with no message")
        .to_string();
    let code = error
        .get("code")
        .and_then(Value::as_i64)
        .or_else(|| value.get("code").and_then(Value::as_i64));
    let (class, retryable) = classify_error(status, code, &message);
    Some(StreamError {
        message,
        code,
        class,
        retryable,
        status,
    })
}

/// A failure carried by one SSE frame, even on an HTTP 200.
///
/// OpenRouter documents both spellings: an `error` at the top level of the
/// frame, or an `error` beside partial content on the first choice. The second
/// is why a mid-stream failure still yields a legible message instead of a
/// silently truncated answer.
pub(crate) fn chunk_error(frame: &Value) -> Option<StreamError> {
    if let Some(error) = read_error(frame, None) {
        return Some(error);
    }
    let embedded = frame
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|choices| choices.first())
        .and_then(|choice| choice.get("error"))?;
    let mut envelope = json!({ "error": embedded.clone() });
    if let Some(code) = frame.get("code") {
        envelope["code"] = code.clone();
    }
    read_error(&envelope, None)
}

/// Normalize one parsed SSE frame into deltas.
///
/// OpenAI-shaped: `choices[0].delta` carries text, reasoning and tool-call
/// fragments; `choices[0].finish_reason` ends the turn; `usage` (OpenRouter's
/// own accounting) rides the last frame. A frame with none of those is ignored
/// rather than guessed at, which is what makes the keep-alive comments and any
/// future metadata frames harmless.
pub(crate) fn normalize_chunk(frame: &Value) -> Vec<AgentDelta> {
    let mut deltas = Vec::new();
    let choice = frame
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|choices| choices.first());

    if let Some(delta) = choice.and_then(|choice| choice.get("delta")) {
        if let Some(text) = delta.get("content").and_then(Value::as_str) {
            if !text.is_empty() {
                deltas.push(AgentDelta::Text {
                    text: text.to_string(),
                });
            }
        }
        // OpenRouter streams reasoning as a plain `reasoning` string or as typed
        // `reasoning_details` parts, depending on the upstream provider.
        let mut reasoning = String::new();
        if let Some(text) = delta.get("reasoning").and_then(Value::as_str) {
            reasoning.push_str(text);
        }
        for part in delta
            .get("reasoning_details")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            for key in ["text", "summary"] {
                if let Some(text) = part.get(key).and_then(Value::as_str) {
                    reasoning.push_str(text);
                }
            }
        }
        if !reasoning.is_empty() {
            deltas.push(AgentDelta::Reasoning { text: reasoning });
        }
        for call in delta
            .get("tool_calls")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let function = call.get("function");
            deltas.push(AgentDelta::ToolCall {
                index: call.get("index").and_then(Value::as_u64).unwrap_or(0),
                id: call.get("id").and_then(Value::as_str).map(str::to_string),
                name: function
                    .and_then(|function| function.get("name"))
                    .and_then(Value::as_str)
                    .map(str::to_string),
                arguments: function
                    .and_then(|function| function.get("arguments"))
                    .and_then(Value::as_str)
                    .map(str::to_string),
            });
        }
    }

    if let Some(reason) = choice
        .and_then(|choice| choice.get("finish_reason"))
        .and_then(Value::as_str)
    {
        deltas.push(AgentDelta::Finish {
            reason: FinishReason::from_native(Some(reason)),
            native: frame
                .get("native_finish_reason")
                .and_then(Value::as_str)
                .map(str::to_string),
            request_id: frame.get("id").and_then(Value::as_str).map(str::to_string),
        });
    }

    if let Some(usage) = frame.get("usage").and_then(Usage::from_value) {
        deltas.push(AgentDelta::Usage(usage));
    }
    deltas
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request() -> ModelRequest {
        ModelRequest {
            model: "anthropic/claude-sonnet-5.5".into(),
            messages: vec![json!({"role": "user", "content": "hi"})],
            tools: None,
            tool_choice: None,
            max_tokens: None,
            temperature: None,
            provider: None,
        }
    }

    #[test]
    fn body_streams_and_never_sends_the_deprecated_usage_hint() {
        let body = request().body();
        assert_eq!(body["stream"], json!(true));
        assert_eq!(body["model"], json!("anthropic/claude-sonnet-5.5"));
        assert_eq!(body["messages"][0]["role"], json!("user"));
        assert!(body.get("tools").is_none(), "no tools means no tools key");
        assert!(body.get("stream_options").is_none());
        assert!(body.get("usage").is_none());
    }

    #[test]
    fn body_carries_generation_parameters_and_tools_when_given() {
        let mut request = request();
        request.max_tokens = Some(4096);
        request.temperature = Some(0.2);
        request.tools = Some(vec![
            json!({"type": "function", "function": {"name": "read_page"}}),
        ]);
        request.tool_choice = Some(json!("auto"));
        request.provider = Some(json!({"sort": "throughput"}));
        let body = request.body();
        assert_eq!(body["max_tokens"], json!(4096));
        assert_eq!(body["tools"][0]["function"]["name"], json!("read_page"));
        assert_eq!(body["tool_choice"], json!("auto"));
        assert_eq!(body["provider"]["sort"], json!("throughput"));
    }

    #[test]
    fn an_empty_tool_list_is_omitted() {
        let mut request = request();
        request.tools = Some(Vec::new());
        assert!(request.body().get("tools").is_none());
    }

    #[test]
    fn content_and_reasoning_fragments_become_separate_deltas() {
        let frame = json!({"choices": [{"delta": {"content": "Hel"}}]});
        assert_eq!(
            normalize_chunk(&frame),
            vec![AgentDelta::Text { text: "Hel".into() }]
        );

        let frame = json!({"choices": [{"delta": {"reasoning": "thinking"}}]});
        assert_eq!(
            normalize_chunk(&frame),
            vec![AgentDelta::Reasoning {
                text: "thinking".into()
            }]
        );

        let frame = json!({"choices": [{"delta": {"reasoning_details": [
            {"type": "reasoning.text", "text": "a"},
            {"type": "reasoning.summary", "summary": "b"}
        ]}}]});
        assert_eq!(
            normalize_chunk(&frame),
            vec![AgentDelta::Reasoning { text: "ab".into() }]
        );
    }

    #[test]
    fn empty_content_is_not_a_delta() {
        let frame = json!({"choices": [{"delta": {"content": ""}}]});
        assert!(normalize_chunk(&frame).is_empty());
    }

    #[test]
    fn a_tool_call_fragment_carries_index_id_name_and_arguments() {
        let frame = json!({"choices": [{"delta": {"tool_calls": [
            {"index": 0, "id": "call_1", "type": "function",
             "function": {"name": "read_page", "arguments": ""}}
        ]}}]});
        assert_eq!(
            normalize_chunk(&frame),
            vec![AgentDelta::ToolCall {
                index: 0,
                id: Some("call_1".into()),
                name: Some("read_page".into()),
                arguments: Some(String::new()),
            }]
        );

        // Later fragments carry only the index and more argument text.
        let frame = json!({"choices": [{"delta": {"tool_calls": [
            {"index": 0, "function": {"arguments": "{\"name\":\"A\"}"}}
        ]}}]});
        assert_eq!(
            normalize_chunk(&frame),
            vec![AgentDelta::ToolCall {
                index: 0,
                id: None,
                name: None,
                arguments: Some("{\"name\":\"A\"}".into()),
            }]
        );
    }

    #[test]
    fn finish_reasons_map_onto_the_sdk_vocabulary() {
        for (native, expected) in [
            ("stop", FinishReason::Stop),
            ("tool_calls", FinishReason::ToolCalls),
            // OpenRouter turns output-token limits into a length finish, which
            // the SDK recovers from as "max-tokens".
            ("length", FinishReason::MaxTokens),
            ("content_filter", FinishReason::ContentFilter),
            ("something_new", FinishReason::Unknown),
        ] {
            assert_eq!(FinishReason::from_native(Some(native)), expected);
        }
        assert_eq!(FinishReason::from_native(None), FinishReason::Unknown);

        let frame = json!({"id": "gen-1", "native_finish_reason": "stop",
                           "choices": [{"delta": {}, "finish_reason": "tool_calls"}]});
        assert_eq!(
            normalize_chunk(&frame),
            vec![AgentDelta::Finish {
                reason: FinishReason::ToolCalls,
                native: Some("stop".into()),
                request_id: Some("gen-1".into()),
            }]
        );
    }

    #[test]
    fn usage_maps_cached_and_cache_write_and_cost_and_byok() {
        let frame = json!({"usage": {
            "completion_tokens": 2,
            "completion_tokens_details": {"reasoning_tokens": 7},
            "cost": 0.95,
            "cost_details": {"upstream_inference_cost": 19},
            "prompt_tokens": 194,
            "prompt_tokens_details": {"cached_tokens": 11, "cache_write_tokens": 100},
            "total_tokens": 196,
            "is_byok": true
        }});
        let usage = Usage::from_value(&frame["usage"]).unwrap();
        assert_eq!(usage.prompt_tokens, 194);
        assert_eq!(usage.completion_tokens, 2);
        assert_eq!(usage.total_tokens, 196);
        assert_eq!(usage.cached_tokens, 11);
        assert_eq!(usage.cache_write_tokens, 100);
        assert_eq!(usage.reasoning_tokens, 7);
        assert_eq!(usage.cost, Some(0.95));
        assert!(usage.is_byok);
        assert_eq!(normalize_chunk(&frame), vec![AgentDelta::Usage(usage)]);
    }

    #[test]
    fn a_usage_less_or_non_object_frame_yields_no_usage() {
        assert!(Usage::from_value(&json!(null)).is_none());
        assert!(Usage::from_value(&json!("nope")).is_none());
        let frame = json!({"choices": [{"delta": {"content": "x"}}]});
        assert!(!normalize_chunk(&frame)
            .iter()
            .any(|delta| matches!(delta, AgentDelta::Usage(_))));
    }

    #[test]
    fn a_top_level_error_frame_is_a_stream_error() {
        let frame = json!({"error": {"code": 402, "message": "Insufficient credits"}});
        let error = chunk_error(&frame).expect("an error frame");
        assert_eq!(error.code, Some(402));
        assert_eq!(error.class, "unknown");
        assert!(!error.retryable, "402 is a permanent failure");
    }

    #[test]
    fn an_error_beside_partial_content_is_still_found() {
        let frame = json!({"choices": [{"delta": {"content": "part"},
                                        "error": {"message": "Provider returned error"}}]});
        let error = chunk_error(&frame).expect("an error beside content");
        assert_eq!(error.message, "Provider returned error");
        assert!(error.retryable, "the documented transient provider quirk");
    }

    #[test]
    fn a_healthy_frame_has_no_error() {
        let frame = json!({"choices": [{"delta": {"content": "ok"}, "finish_reason": "stop"}]});
        assert!(chunk_error(&frame).is_none());
    }

    #[test]
    fn credentials_and_context_window_are_never_retried() {
        assert_eq!(classify_error(Some(401), None, "nope"), ("auth", false));
        assert_eq!(
            classify_error(Some(403), None, "forbidden"),
            ("auth", false)
        );
        assert_eq!(
            classify_error(
                None,
                None,
                "This model's maximum context length is 200000 tokens"
            ),
            ("context_window_exceeded", false)
        );
        assert_eq!(
            classify_error(Some(400), None, "bad request"),
            ("unknown", false)
        );
        assert_eq!(
            classify_error(Some(402), None, "credits"),
            ("unknown", false)
        );
    }

    #[test]
    fn transient_failures_are_retryable() {
        assert_eq!(
            classify_error(Some(429), None, "rate limited"),
            ("unknown", true)
        );
        assert_eq!(
            classify_error(Some(503), None, "unavailable"),
            ("unknown", true)
        );
        assert_eq!(classify_error(Some(500), None, "boom"), ("unknown", true));
        assert_eq!(
            classify_error(None, None, "Provider returned error"),
            ("unknown", true)
        );
        assert_eq!(
            classify_error(None, None, "connection reset by peer"),
            ("unknown", true)
        );
        assert_eq!(
            classify_error(None, None, "something odd"),
            ("unknown", false)
        );
    }

    #[test]
    fn the_provider_code_is_a_status_when_no_http_status_was_captured() {
        assert_eq!(
            classify_error(None, Some(429), "slow down"),
            ("unknown", true)
        );
        assert_eq!(classify_error(None, Some(401), "no key"), ("auth", false));
    }

    #[test]
    fn a_read_error_accepts_a_string_or_an_object() {
        let object = read_error(&json!({"error": {"message": "x", "code": 3}}), Some(500)).unwrap();
        assert_eq!(object.code, Some(3));
        assert_eq!(object.status, Some(500));
        let bare = read_error(&json!({"error": "plain"}), None).unwrap();
        assert_eq!(bare.message, "plain");
    }

    #[test]
    fn stream_end_helpers_shape_both_outcomes() {
        let done = StreamEnd::done(FinishReason::Stop, None);
        assert!(done.ok);
        assert_eq!(done.error, None);
        let failed = StreamEnd::failed(StreamError {
            message: "boom".into(),
            code: None,
            class: "unknown",
            retryable: true,
            status: Some(503),
        });
        assert!(!failed.ok);
        assert_eq!(failed.reason, Some(FinishReason::Error));
        assert_eq!(failed.error.unwrap().status, Some(503));
    }
}

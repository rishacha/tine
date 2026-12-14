//! The model proxy's driver: one HTTP stream per model call.
//!
//! Rust owns this whole path (ADR 0081). The key is attached here and nowhere
//! else; the webview never sees it and never opens a socket for inference. A call
//! is a spawned task that reads the SSE body in chunks, normalizes each frame
//! ([`super::protocol`]) and emits it to the requesting window; that window's
//! adapter turns the deltas into the SDK's `AgentModelEvent`s. Aborting a stream
//! is aborting the task, which drops the HTTP response with it.

use super::openrouter::{pre_stream_error, sse_line, SseLine};
use super::protocol::{
    chunk_error, normalize_chunk, AgentDelta, FinishReason, ModelRequest, StreamEnd, StreamError,
    Usage, APP_TITLE, CHAT_COMPLETIONS_URL,
};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::Emitter;

/// Per-delta event, window-scoped. Named for the adapter, not for the UI.
pub(crate) const DELTA_EVENT: &str = "agent-model-delta";
/// Terminal event: either the finish reason, or the failure.
pub(crate) const END_EVENT: &str = "agent-model-ended";

/// A frame the parser could not read is never a hard failure, but it is worth a
/// line in the flight recorder: it means the wire format moved.
const UNPARSED_FRAME: &str = "agent-model-frame-unparsed";
/// A stream that ended without a finish reason. The SDK treats this as "possibly
/// truncated" and carries on, so it is informative only.
const UNFINISHED_STREAM: &str = "agent-model-stream-ran-out";

/// How long one model call may run before Rust gives up. Generous: a long
/// reasoning turn on a slow model is normal, and the user can always cancel.
const CALL_TIMEOUT: Duration = Duration::from_secs(900);
/// A refusal or an error body is small (the documented envelope). The cap stops a
/// hostile or broken gateway from filling memory before we can read it.
const ERROR_BODY_LIMIT: usize = 64 * 1024;

/// In-flight calls, by stream id. Process-wide, like the plugin runtime: a stream
/// is identified by its own id, so no per-graph or per-window state is needed to
/// abort one.
fn registry() -> &'static Mutex<HashMap<String, tauri::async_runtime::JoinHandle<()>>> {
    static REGISTRY: OnceLock<Mutex<HashMap<String, tauri::async_runtime::JoinHandle<()>>>> =
        OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

/// The next stream id. A counter, not a uuid: an id is only meaningful to the
/// window that asked for it, and a counter keeps ids short and ordered in a log.
fn next_stream_id() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    format!("agent-{}", NEXT.fetch_add(1, Ordering::Relaxed))
}

/// A payload for [`DELTA_EVENT`].
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DeltaEvent<'a> {
    stream_id: &'a str,
    delta: AgentDelta,
}

/// A payload for [`END_EVENT`].
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct EndEvent<'a> {
    stream_id: &'a str,
    end: StreamEnd,
}

/// Start a model call streaming to `window_label`, with the key already resolved
/// by the caller (which is the layer that knows where keys live). Returns the
/// stream id the caller aborts with.
pub(crate) fn start(
    app: &tauri::AppHandle,
    window_label: &str,
    request: ModelRequest,
    key: String,
) -> String {
    let stream_id = next_stream_id();
    let app = app.clone();
    let window_label = window_label.to_string();
    let id = stream_id.clone();
    let handle = tauri::async_runtime::spawn(async move {
        run(&app, &window_label, &id, request, &key).await;
        registry().lock().unwrap().remove(&id);
    });
    registry().lock().unwrap().insert(stream_id.clone(), handle);
    stream_id
}

/// Abort an in-flight call. `false` when it already finished: cancelling a stream
/// that just ended is not an error.
pub(crate) fn abort(stream_id: &str) -> bool {
    match registry().lock().unwrap().remove(stream_id) {
        Some(handle) => {
            handle.abort();
            true
        }
        None => false,
    }
}

fn emit_delta(app: &tauri::AppHandle, window_label: &str, stream_id: &str, delta: AgentDelta) {
    let _ = app.emit_to(window_label, DELTA_EVENT, DeltaEvent { stream_id, delta });
}

fn emit_end(app: &tauri::AppHandle, window_label: &str, stream_id: &str, end: StreamEnd) {
    let _ = app.emit_to(window_label, END_EVENT, EndEvent { stream_id, end });
}

/// A failure with no HTTP status: the request never reached a server, or the
/// connection dropped mid-flight. Classified by the same rules as a refusal, so
/// a timeout is retryable and a bad key is not.
fn transport_error(message: &str) -> StreamError {
    let (class, retryable) = super::protocol::classify_error(None, None, message);
    StreamError {
        message: message.to_string(),
        code: None,
        class,
        retryable,
        status: None,
    }
}

/// Read a response body, never more than `limit` bytes. Used for a refusal, whose
/// body is the authority on the message, and for the model catalogue, which is a
/// megabyte of JSON. The cap is a parameter because the two callers have genuinely
/// different sizes in mind; what they share is "read it, but not unboundedly".
pub(crate) async fn read_capped(mut response: reqwest::Response, limit: usize) -> String {
    let mut buffer: Vec<u8> = Vec::new();
    while buffer.len() < limit {
        match response.chunk().await {
            Ok(Some(chunk)) => buffer.extend_from_slice(&chunk),
            Ok(None) => break,
            // A body we cannot finish reading still names the failure: the status
            // is already known to the caller.
            Err(_) => break,
        }
    }
    buffer.truncate(limit);
    String::from_utf8_lossy(&buffer).into_owned()
}

/// The task body: send, stream, emit the end.
async fn run(
    app: &tauri::AppHandle,
    window_label: &str,
    stream_id: &str,
    request: ModelRequest,
    key: &str,
) {
    let body = match serde_json::to_string(&request.body()) {
        Ok(body) => body,
        Err(error) => {
            emit_end(
                app,
                window_label,
                stream_id,
                StreamEnd::failed(transport_error(&error.to_string())),
            );
            return;
        }
    };
    // reqwest is built with `default-features = false`, so it has no `json`
    // feature: the body is serialized above and the content type set by hand.
    let client = match reqwest::Client::builder().timeout(CALL_TIMEOUT).build() {
        Ok(client) => client,
        Err(error) => {
            emit_end(
                app,
                window_label,
                stream_id,
                StreamEnd::failed(transport_error(&error.to_string())),
            );
            return;
        }
    };
    let response = client
        .post(CHAT_COMPLETIONS_URL)
        .header("authorization", format!("Bearer {key}"))
        .header("content-type", "application/json")
        .header("x-title", APP_TITLE)
        .body(body)
        .send()
        .await;
    let response = match response {
        Ok(response) => response,
        Err(error) => {
            emit_end(
                app,
                window_label,
                stream_id,
                StreamEnd::failed(transport_error(&error.to_string())),
            );
            return;
        }
    };

    let status = response.status();
    if !status.is_success() {
        // OpenRouter's status equals `error.code` when it never started the
        // request, so the body is what the user should read.
        let body = read_capped(response, ERROR_BODY_LIMIT).await;
        emit_end(
            app,
            window_label,
            stream_id,
            StreamEnd::failed(pre_stream_error(status.as_u16(), &body)),
        );
        return;
    }

    let end = stream_body(app, window_label, stream_id, response).await;
    emit_end(app, window_label, stream_id, end);
}

/// Read the SSE body line by line and emit each normalized delta.
///
/// Bytes are buffered until a newline and decoded as one line, so a multi-byte
/// character split across two chunks is never mangled — the common case, because
/// a chunk boundary respects no character. A failure inside the stream ends it as
/// a stream error rather than a silent truncation, which is what keeps a
/// half-finished answer from looking like a complete one.
async fn stream_body(
    app: &tauri::AppHandle,
    window_label: &str,
    stream_id: &str,
    mut response: reqwest::Response,
) -> StreamEnd {
    let mut buffer: Vec<u8> = Vec::new();
    let mut finish: Option<FinishReason> = None;
    let mut usage: Option<Usage> = None;

    loop {
        let chunk = match response.chunk().await {
            Ok(chunk) => chunk,
            Err(error) => return StreamEnd::failed(transport_error(&error.to_string())),
        };
        let Some(chunk) = chunk else {
            break;
        };
        buffer.extend_from_slice(&chunk);
        while let Some(newline) = buffer.iter().position(|byte| *byte == b'\n') {
            let line: Vec<u8> = buffer.drain(..=newline).collect();
            match handle_line(app, window_label, stream_id, &line, &mut finish, &mut usage) {
                LineOutcome::Continue => {}
                LineOutcome::Done => {
                    return StreamEnd::done(finish.unwrap_or(FinishReason::Unknown), usage);
                }
                LineOutcome::Failed(error) => return StreamEnd::failed(error),
            }
        }
    }

    // A body that ends without a trailing newline still holds one last frame.
    if !buffer.is_empty() {
        if let LineOutcome::Failed(error) = handle_line(
            app,
            window_label,
            stream_id,
            &buffer,
            &mut finish,
            &mut usage,
        ) {
            return StreamEnd::failed(error);
        }
    }
    if finish.is_none() {
        crate::debug::diag(UNFINISHED_STREAM);
    }
    StreamEnd::done(finish.unwrap_or(FinishReason::Unknown), usage)
}

/// What one line told the reader to do next.
enum LineOutcome {
    Continue,
    Done,
    Failed(StreamError),
}

/// One line: classify, parse, normalize, emit.
///
/// `stream_id` is one of the arguments here; the parameter list is long because
/// this is the one place where a frame fans out to the window, the finish reason
/// and the usage accumulator at once.
#[allow(clippy::too_many_arguments)]
fn handle_line(
    app: &tauri::AppHandle,
    window_label: &str,
    stream_id: &str,
    line: &[u8],
    finish: &mut Option<FinishReason>,
    usage: &mut Option<Usage>,
) -> LineOutcome {
    let text = String::from_utf8_lossy(line);
    let payload = match sse_line(&text) {
        SseLine::Ignore => return LineOutcome::Continue,
        SseLine::Done => return LineOutcome::Done,
        SseLine::Data(payload) => payload,
    };
    let Ok(frame) = serde_json::from_str::<serde_json::Value>(payload) else {
        // Never fatal: a line we cannot read is dropped, and the next frame
        // decides what happened.
        crate::debug::diag(UNPARSED_FRAME);
        return LineOutcome::Continue;
    };
    if let Some(error) = chunk_error(&frame) {
        return LineOutcome::Failed(error);
    }
    for delta in normalize_chunk(&frame) {
        match &delta {
            AgentDelta::Finish { reason, .. } => *finish = Some(*reason),
            AgentDelta::Usage(seen) => *usage = Some(seen.clone()),
            _ => {}
        }
        emit_delta(app, window_label, stream_id, delta);
    }
    LineOutcome::Continue
}

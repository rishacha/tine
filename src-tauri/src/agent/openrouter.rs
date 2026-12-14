//! The provider transport's edges: SSE framing and refusals before the stream.
//!
//! Kept apart from [`super::stream`]'s async driver so every rule the wire format
//! imposes is a pure function with a test — which lines carry data, which are the
//! `: OPENROUTER PROCESSING` keep-alive, where the stream ends, and what a
//! refusal before it looks like. What is *inside* a frame is
//! [`super::protocol::normalize_chunk`]'s job.

use super::protocol::{classify_error, read_error, StreamError};
use serde_json::{json, Value};

/// The terminal sentinel OpenRouter sends after the last frame.
const DONE: &str = "[DONE]";

/// One line of an SSE body, classified.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SseLine<'a> {
    /// A `data:` payload: a JSON frame, or the [`DONE`] sentinel.
    Data(&'a str),
    /// The end of the stream.
    Done,
    /// A comment (`: OPENROUTER PROCESSING` keep-alives), a blank separator, an
    /// unknown field, or an empty payload. Ignored, never guessed at.
    Ignore,
}

/// Classify one SSE line.
///
/// Frames arrive as `data: {json}` lines separated by blank lines, with `:`
/// comment lines interleaved as keep-alives. Anything else is ignored: a long
/// stream must never fail because of a line we do not recognise. The terminator is
/// trimmed here rather than by the caller, so a line handed over whole (the usual
/// case, straight from the byte buffer) reads the same as one pre-trimmed.
pub(crate) fn sse_line(line: &str) -> SseLine<'_> {
    let line = line.trim_end_matches(['\r', '\n']);
    if line.is_empty() || line.starts_with(':') {
        return SseLine::Ignore;
    }
    let Some(payload) = line.strip_prefix("data:") else {
        return SseLine::Ignore;
    };
    let payload = payload.trim_start();
    if payload == DONE {
        return SseLine::Done;
    }
    if payload.is_empty() {
        return SseLine::Ignore;
    }
    SseLine::Data(payload)
}

/// Turn a non-2xx response into a [`StreamError`].
///
/// OpenRouter documents the HTTP status as equal to `error.code` for a request it
/// never started, so the body is the authority on the message; the status is the
/// fallback when the body is unreadable (an empty body, a proxy's HTML page).
/// Both the documented envelope and a bare error object are accepted, because a
/// gateway in front of the API may unwrap one.
pub(crate) fn pre_stream_error(status: u16, body: &str) -> StreamError {
    let parsed = serde_json::from_str::<Value>(body).ok();
    let envelope = parsed.map(|value| {
        if value.get("error").is_some() {
            value
        } else {
            json!({ "error": value })
        }
    });
    if let Some(error) = envelope
        .as_ref()
        .and_then(|value| read_error(value, Some(status)))
    {
        return error;
    }
    let trimmed = body.trim();
    let message = if trimmed.is_empty() {
        format!("OpenRouter refused the request with HTTP {status}")
    } else {
        trimmed.chars().take(300).collect()
    };
    let (class, retryable) = classify_error(Some(status), None, &message);
    StreamError {
        message,
        code: Some(i64::from(status)),
        class,
        retryable,
        status: Some(status),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_data_line_carries_its_payload_with_or_without_the_space() {
        assert_eq!(sse_line("data: {\"a\":1}"), SseLine::Data("{\"a\":1}"));
        assert_eq!(sse_line("data:{\"a\":1}"), SseLine::Data("{\"a\":1}"));
        assert_eq!(
            sse_line("data: {\"a\":1}\r\n"),
            SseLine::Data("{\"a\":1}"),
            "a CRLF body line keeps the same payload"
        );
    }

    #[test]
    fn the_done_sentinel_ends_the_stream() {
        assert_eq!(sse_line("data: [DONE]"), SseLine::Done);
        assert_eq!(sse_line("data:[DONE]"), SseLine::Done);
    }

    #[test]
    fn keep_alives_blanks_unknown_fields_and_empty_payloads_are_ignored() {
        for line in [
            ": OPENROUTER PROCESSING",
            "",
            "\r",
            "event: message",
            "id: 42",
            "data:",
            "data: ",
            "garbage",
        ] {
            assert_eq!(sse_line(line), SseLine::Ignore, "line: {line:?}");
        }
    }

    #[test]
    fn the_documented_envelope_is_read_verbatim() {
        let error = pre_stream_error(
            402,
            r#"{"error":{"code":402,"message":"Insufficient credits"}}"#,
        );
        assert_eq!(error.message, "Insufficient credits");
        assert_eq!(error.code, Some(402));
        assert_eq!(error.status, Some(402));
        assert!(!error.retryable, "402 is permanent");
    }

    #[test]
    fn a_bare_error_object_is_accepted_too() {
        let error = pre_stream_error(429, r#"{"code":429,"message":"Rate limit exceeded"}"#);
        assert_eq!(error.message, "Rate limit exceeded");
        assert!(error.retryable, "429 is transient");
    }

    #[test]
    fn an_unauthorized_status_is_classified_as_auth_even_from_an_empty_body() {
        let error = pre_stream_error(401, "");
        assert_eq!(error.class, "auth");
        assert!(!error.retryable);
        assert_eq!(error.code, Some(401));
        assert!(
            error.message.contains("401"),
            "the status is named: {error:?}"
        );
    }

    #[test]
    fn a_non_json_body_becomes_the_message_and_does_not_panic() {
        let error = pre_stream_error(502, "<html>Bad Gateway</html>");
        assert_eq!(error.message, "<html>Bad Gateway</html>");
        assert!(error.retryable, "502 is transient");
    }

    #[test]
    fn a_very_long_body_is_truncated_to_a_showable_message() {
        let error = pre_stream_error(500, &"x".repeat(5_000));
        assert_eq!(error.message.chars().count(), 300);
    }
}

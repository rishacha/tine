//! Git smart-HTTP backend: authorize, then delegate the pack protocol to
//! `git http-backend` (the same CGI GitLab/Gitea drive under the hood).
//!
//! Tine's client speaks exactly this: `GET /<o>/<r>.git/info/refs?service=…`
//! and `POST /<o>/<r>.git/git-{upload,receive}-pack`, HTTP Basic token auth,
//! strict `application/x-git-*-{advertisement,result}` content types.

use axum::body::{Body, Bytes};
use axum::http::{header, HeaderMap, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

use crate::state::AppState;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Service {
    UploadPack,
    ReceivePack,
}

impl Service {
    pub fn name(self) -> &'static str {
        match self {
            Service::UploadPack => "upload-pack",
            Service::ReceivePack => "receive-pack",
        }
    }
}

pub struct GitRequest<'a> {
    pub owner: &'a str,
    pub repo: &'a str,
    pub service: Service,
    /// `true` for the `GET …/info/refs` advertisement.
    pub info_refs: bool,
    pub method: &'a Method,
    pub uri: &'a Uri,
    pub headers: &'a HeaderMap,
    pub remote_user: &'a str,
    pub body: Bytes,
}

/// Run the git backend and translate its CGI output into an HTTP response.
pub async fn serve(state: &AppState, req: GitRequest<'_>) -> Result<Response, anyhow::Error> {
    let repos_dir = state.config.repos_dir();
    let repo_dir = repos_dir.join(req.owner).join(format!("{}.git", req.repo));
    if !repo_dir.is_dir() {
        return Ok((StatusCode::NOT_FOUND, "repository not found").into_response());
    }

    let path_info = if req.info_refs {
        format!("/{}/{}.git/info/refs", req.owner, req.repo)
    } else {
        format!("/{}/{}.git/git-{}", req.owner, req.repo, req.service.name())
    };
    let query = if req.info_refs {
        req.uri.query().unwrap_or("").to_string()
    } else {
        String::new()
    };

    let mut cmd = Command::new(&state.config.git_bin);
    cmd.arg("http-backend")
        .env("GIT_PROJECT_ROOT", &repos_dir)
        .env("GIT_HTTP_EXPORT_ALL", "1")
        .env("GIT_HTTP_MAX_REQUEST_BUFFER", "100M")
        .env("PATH_INFO", &path_info)
        .env("QUERY_STRING", &query)
        .env("REQUEST_METHOD", req.method.as_str())
        .env("SERVER_PROTOCOL", "HTTP/1.1")
        .env("GATEWAY_INTERFACE", "CGI/1.1")
        .env("REMOTE_USER", req.remote_user)
        .env("REMOTE_ADDR", "0.0.0.0")
        .env("CONTENT_LENGTH", req.body.len().to_string())
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    if let Some(ct) = req
        .headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
    {
        cmd.env("CONTENT_TYPE", ct);
    }
    if let Some(gp) = req
        .headers
        .get("Git-Protocol")
        .and_then(|v| v.to_str().ok())
    {
        cmd.env("HTTP_GIT_PROTOCOL", gp);
    }

    let mut child = cmd.spawn()?;
    if !req.body.is_empty() {
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(&req.body).await?;
            stdin.shutdown().await?;
        }
    } else {
        drop(child.stdin.take());
    }

    let output = child.wait_with_output().await?;
    if !output.stderr.is_empty() {
        tracing::debug!(stderr = %String::from_utf8_lossy(&output.stderr), "git http-backend");
    }

    let (status, headers, body) = parse_cgi(&output.stdout);
    let mut builder = Response::builder().status(status);
    for (key, value) in headers {
        if key.eq_ignore_ascii_case("status") {
            continue;
        }
        builder = builder.header(key, value);
    }
    Ok(builder.body(Body::from(body))?)
}

/// Split a CGI response (`headers`, blank line, `body`) into its parts.
fn parse_cgi(out: &[u8]) -> (StatusCode, Vec<(String, String)>, Vec<u8>) {
    let (head, body) = match find_double_newline(out) {
        Some(idx) => (&out[..idx.0], &out[idx.1..]),
        None => (out, &[][..]),
    };

    let mut status = StatusCode::OK;
    let mut headers = Vec::new();
    for line in head.split(|&b| b == b'\n') {
        let line = strip_cr(line);
        if line.is_empty() {
            continue;
        }
        let Some(colon) = line.iter().position(|&b| b == b':') else {
            continue;
        };
        let key = String::from_utf8_lossy(&line[..colon]).trim().to_string();
        let value = String::from_utf8_lossy(&line[colon + 1..])
            .trim()
            .to_string();
        if key.eq_ignore_ascii_case("status") {
            let code = value
                .split_whitespace()
                .next()
                .and_then(|c| c.parse::<u16>().ok())
                .and_then(|c| StatusCode::from_u16(c).ok())
                .unwrap_or(StatusCode::OK);
            status = code;
        } else {
            headers.push((key, value));
        }
    }
    (status, headers, body.to_vec())
}

/// Index of the blank line separating headers from body, and the offset just
/// past it. Handles both CRLF and bare LF.
fn find_double_newline(bytes: &[u8]) -> Option<(usize, usize)> {
    for i in 0..bytes.len() {
        if bytes[i] == b'\n' {
            if i + 1 < bytes.len() && bytes[i + 1] == b'\n' {
                return Some((i, i + 2));
            }
            if i + 2 < bytes.len() && bytes[i + 1] == b'\r' && bytes[i + 2] == b'\n' {
                return Some((i, i + 3));
            }
        }
    }
    None
}

fn strip_cr(line: &[u8]) -> &[u8] {
    if line.last() == Some(&b'\r') {
        &line[..line.len() - 1]
    } else {
        line
    }
}

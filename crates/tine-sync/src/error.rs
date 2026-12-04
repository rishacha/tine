//! A single error type that renders to an HTTP response.

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};

#[derive(Debug)]
#[allow(dead_code)] // some variants are used by the web UI paths only
pub enum AppError {
    /// 400 with a message.
    BadRequest(String),
    /// 401 (git transport sends a Basic challenge separately).
    Unauthorized,
    /// 403.
    Forbidden(String),
    /// 404.
    NotFound(String),
    /// 500 with a logged cause.
    Internal(anyhow::Error),
}

impl AppError {
    pub fn internal(err: impl Into<anyhow::Error>) -> Self {
        AppError::Internal(err.into())
    }
}

impl<E> From<E> for AppError
where
    E: Into<anyhow::Error>,
{
    fn from(err: E) -> Self {
        AppError::Internal(err.into())
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            AppError::BadRequest(m) => (StatusCode::BAD_REQUEST, m),
            AppError::Unauthorized => (StatusCode::UNAUTHORIZED, "authentication required".into()),
            AppError::Forbidden(m) => (StatusCode::FORBIDDEN, m),
            AppError::NotFound(m) => (StatusCode::NOT_FOUND, m),
            AppError::Internal(err) => {
                tracing::error!(error = %err, "internal error");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "internal server error".to_string(),
                )
            }
        };
        (status, message).into_response()
    }
}

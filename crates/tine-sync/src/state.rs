//! Shared application state handed to every handler.

use std::sync::Arc;

use crate::config::Config;
use crate::db::Db;
use crate::oidc::Oidc;

#[derive(Clone)]
pub struct AppState {
    pub config: Arc<Config>,
    pub db: Db,
    pub oidc: Option<Arc<Oidc>>,
}

impl AppState {
    pub fn new(config: Arc<Config>, db: Db, oidc: Option<Arc<Oidc>>) -> Self {
        Self { config, db, oidc }
    }

    /// Whether cookies should carry the `Secure` attribute (HTTPS external URL).
    pub fn secure_cookies(&self) -> bool {
        self.config.external_url.starts_with("https://")
    }
}

//! Runtime configuration, from environment variables (with CLI overrides).
//!
//! Everything the server needs is a plain env var so the container is
//! configured entirely from Compose — no config file to seed.

use std::path::PathBuf;

use clap::Parser;

#[derive(Parser, Debug)]
#[command(
    name = "tine-sync",
    version,
    about = "Self-hosted git sync server for Tine"
)]
pub struct Cli {
    /// Address to listen on.
    #[arg(long, env = "TINE_SYNC_LISTEN", default_value = "0.0.0.0:8080")]
    pub listen: String,

    /// Data directory (holds `repos/` and the SQLite database).
    #[arg(long, env = "TINE_SYNC_DATA_DIR", default_value = "/data")]
    pub data_dir: PathBuf,

    /// Public base URL of this server (used for OIDC redirect + display).
    #[arg(
        long,
        env = "TINE_SYNC_EXTERNAL_URL",
        default_value = "http://localhost:8080"
    )]
    pub external_url: String,

    /// Secret used to sign web-session cookies (>= 32 bytes recommended).
    #[arg(long, env = "TINE_SYNC_SESSION_SECRET")]
    pub session_secret: Option<String>,

    /// `git` binary used for the smart-HTTP backend and `git init --bare`.
    #[arg(long, env = "TINE_SYNC_GIT_BIN", default_value = "git")]
    pub git_bin: String,

    /// Maximum buffered request body (bytes) for a git push.
    #[arg(long, env = "TINE_SYNC_MAX_BODY", default_value_t = 1_073_741_824)]
    pub max_body: usize,

    /// Username promoted to instance admin at startup (bootstrap).
    #[arg(long, env = "TINE_SYNC_ADMIN_USERNAME")]
    pub admin_username: Option<String>,

    /// OIDC issuer URL (Authentik application URL, trailing slash optional).
    #[arg(long, env = "TINE_SYNC_OIDC_ISSUER")]
    pub oidc_issuer: Option<String>,

    #[arg(long, env = "TINE_SYNC_OIDC_CLIENT_ID")]
    pub oidc_client_id: Option<String>,

    #[arg(long, env = "TINE_SYNC_OIDC_CLIENT_SECRET")]
    pub oidc_client_secret: Option<String>,

    /// Override the OIDC redirect URL (default: `<external_url>/oauth/callback`).
    #[arg(long, env = "TINE_SYNC_OIDC_REDIRECT_URL")]
    pub oidc_redirect_url: Option<String>,

    /// OIDC scopes (space separated).
    #[arg(
        long,
        env = "TINE_SYNC_OIDC_SCOPES",
        default_value = "openid email profile"
    )]
    pub oidc_scopes: String,
}

#[derive(Clone, Debug)]
pub struct OidcConfig {
    /// Issuer URL, normalized to end with `/` (matches Authentik's `iss`).
    pub issuer: String,
    pub client_id: String,
    pub client_secret: String,
    pub redirect_url: String,
    pub scopes: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct Config {
    pub listen: String,
    pub data_dir: PathBuf,
    pub external_url: String,
    pub session_secret: Vec<u8>,
    pub git_bin: String,
    pub max_body: usize,
    pub admin_username: Option<String>,
    pub oidc: Option<OidcConfig>,
}

impl Config {
    pub fn from_cli(cli: Cli) -> anyhow::Result<Self> {
        let external_url = cli.external_url.trim_end_matches('/').to_string();

        // A session secret is mandatory: without it cookies are forgeable.
        let secret = match cli.session_secret {
            Some(s) if !s.trim().is_empty() => s.into_bytes(),
            _ => anyhow::bail!("TINE_SYNC_SESSION_SECRET is required (use `openssl rand -hex 32`)"),
        };

        let oidc = match (cli.oidc_issuer, cli.oidc_client_id, cli.oidc_client_secret) {
            (Some(issuer), Some(client_id), Some(client_secret))
                if !issuer.trim().is_empty()
                    && !client_id.trim().is_empty()
                    && !client_secret.trim().is_empty() =>
            {
                let mut issuer = issuer.trim().to_string();
                if !issuer.ends_with('/') {
                    issuer.push('/');
                }
                let redirect_url = cli
                    .oidc_redirect_url
                    .unwrap_or_else(|| format!("{external_url}/oauth/callback"));
                Some(OidcConfig {
                    issuer,
                    client_id: client_id.trim().to_string(),
                    client_secret: client_secret.trim().to_string(),
                    redirect_url,
                    scopes: cli
                        .oidc_scopes
                        .split_whitespace()
                        .map(str::to_owned)
                        .collect(),
                })
            }
            (None, None, None) => None,
            _ => anyhow::bail!(
                "OIDC needs all of TINE_SYNC_OIDC_ISSUER, TINE_SYNC_OIDC_CLIENT_ID and TINE_SYNC_OIDC_CLIENT_SECRET"
            ),
        };

        Ok(Self {
            listen: cli.listen,
            data_dir: cli.data_dir,
            external_url,
            session_secret: secret,
            git_bin: cli.git_bin,
            max_body: cli.max_body,
            admin_username: cli.admin_username.map(|s| s.trim().to_lowercase()),
            oidc,
        })
    }

    pub fn repos_dir(&self) -> PathBuf {
        self.data_dir.join("repos")
    }

    pub fn db_path(&self) -> PathBuf {
        self.data_dir.join("tine-sync.sqlite3")
    }
}

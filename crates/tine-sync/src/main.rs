//! `tine-sync` binary entry point.

use std::sync::Arc;

use clap::Parser;
use tine_sync::config::{Cli, Config};
use tine_sync::db::Db;
use tine_sync::oidc::Oidc;
use tine_sync::state::AppState;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let config = Arc::new(Config::from_cli(cli)?);
    std::fs::create_dir_all(config.repos_dir())?;
    let db = Db::open(&config.db_path())?;

    let oidc = match &config.oidc {
        Some(cfg) => Some(Arc::new(Oidc::discover(cfg.clone()).await?)),
        None => {
            tracing::warn!("OIDC not configured — web sign-in is disabled");
            None
        }
    };

    let state = AppState::new(config.clone(), db, oidc);
    let app = tine_sync::routes::router(state);

    let listener = tokio::net::TcpListener::bind(&config.listen).await?;
    tracing::info!(
        listen = %config.listen,
        external_url = %config.external_url,
        repos = %config.repos_dir().display(),
        "tine-sync listening"
    );
    axum::serve(listener, app).await?;
    Ok(())
}



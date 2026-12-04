//! `tine-sync` library: the git smart-HTTP server, auth, RBAC and web UI.
//!
//! The binary (`src/main.rs`) is a thin wrapper over [`run`]-style wiring here
//! so integration tests can start the exact same router in-process.

pub mod auth;
pub mod config;
pub mod db;
pub mod error;
pub mod git_backend;
pub mod html;
pub mod oidc;
pub mod routes;
pub mod state;

//! HTTP routing: git smart-HTTP endpoints (Basic/PAT) and the web admin UI (OIDC).

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Form, Path, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri};
use axum::response::{Html, IntoResponse, Redirect, Response};
use axum::routing::{get, post};
use axum::Router;
use serde::Deserialize;

use crate::auth;
use crate::db::{valid_repo_name, Role};
use crate::git_backend::{self, GitRequest, Service};
use crate::html;
use crate::state::AppState;

pub fn router(state: AppState) -> Router {
    // axum's default body limit is 2 MB; a git push (a whole graph's pack) is
    // far larger, so raise it to the configured ceiling.
    let max_body = state.config.max_body;
    Router::new()
        .route("/healthz", get(healthz))
        // ── git smart-HTTP ───────────────────────────────────────────────────
        .route("/{owner}/{repo}/info/refs", get(git_info_refs))
        .route("/{owner}/{repo}/git-upload-pack", post(git_upload_pack))
        .route("/{owner}/{repo}/git-receive-pack", post(git_receive_pack))
        // ── web UI ───────────────────────────────────────────────────────────
        .route("/", get(dashboard))
        .route("/login", get(login_page))
        .route("/oauth/start", get(oauth_start))
        .route("/oauth/callback", get(oauth_callback))
        .route("/logout", get(logout))
        .route("/repos", post(create_repo))
        .route("/repos/{owner}/{repo}/members", post(add_member))
        .route(
            "/repos/{owner}/{repo}/members/{user}/delete",
            post(remove_member),
        )
        .route("/tokens", post(create_token))
        .route("/tokens/{id}/delete", post(delete_token))
        .layer(DefaultBodyLimit::max(max_body))
        .with_state(state)
}

async fn healthz() -> &'static str {
    "ok"
}

// ── session helpers ──────────────────────────────────────────────────────────

fn cookie_value(headers: &HeaderMap, name: &str) -> Option<String> {
    let raw = headers.get(header::COOKIE)?.to_str().ok()?;
    for part in raw.split(';') {
        let part = part.trim();
        if let Some(value) = part.strip_prefix(&format!("{name}=")) {
            return Some(value.to_string());
        }
    }
    None
}

fn session_user(state: &AppState, headers: &HeaderMap) -> Option<crate::db::User> {
    let value = cookie_value(headers, auth::SESSION_COOKIE)?;
    let user_id = auth::verify_session(&state.config.session_secret, &value)?;
    state.db.user_by_id(user_id).ok().flatten()
}

// ── git transport auth ───────────────────────────────────────────────────────

fn challenge() -> Response {
    let mut resp = (StatusCode::UNAUTHORIZED, "authentication required").into_response();
    resp.headers_mut().insert(
        header::WWW_AUTHENTICATE,
        HeaderValue::from_static("Basic realm=\"tine-sync\""),
    );
    resp
}

/// Resolve `Authorization: Basic user:token` to a user, verifying the PAT.
fn authenticate_git(state: &AppState, headers: &HeaderMap) -> Option<crate::db::User> {
    let (username, token) = auth::basic_credentials(headers)?;
    let user = state.db.user_by_username(&username).ok().flatten()?;
    let hashes = state.db.token_hashes(user.id).ok()?;
    for (id, hash) in hashes {
        if auth::verify_token(&token, &hash) {
            let _ = state.db.touch_token(id);
            return Some(user);
        }
    }
    None
}

// ── git handlers ─────────────────────────────────────────────────────────────

async fn git_info_refs(
    State(state): State<AppState>,
    Path((owner, repo)): Path<(String, String)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let Some(service) = query_service(uri.query()) else {
        return (StatusCode::BAD_REQUEST, "unsupported git service").into_response();
    };
    git_dispatch(
        state,
        owner,
        repo,
        service,
        method,
        uri,
        headers,
        Bytes::new(),
        true,
    )
    .await
}

async fn git_upload_pack(
    State(state): State<AppState>,
    Path((owner, repo)): Path<(String, String)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    git_dispatch(
        state,
        owner,
        repo,
        Service::UploadPack,
        method,
        uri,
        headers,
        body,
        false,
    )
    .await
}

async fn git_receive_pack(
    State(state): State<AppState>,
    Path((owner, repo)): Path<(String, String)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    git_dispatch(
        state,
        owner,
        repo,
        Service::ReceivePack,
        method,
        uri,
        headers,
        body,
        false,
    )
    .await
}

fn query_service(query: Option<&str>) -> Option<Service> {
    for pair in query.unwrap_or("").split('&') {
        if let Some(value) = pair.strip_prefix("service=") {
            return match value {
                "git-upload-pack" => Some(Service::UploadPack),
                "git-receive-pack" => Some(Service::ReceivePack),
                _ => None,
            };
        }
    }
    None
}

#[allow(clippy::too_many_arguments)]
async fn git_dispatch(
    state: AppState,
    owner: String,
    repo: String,
    service: Service,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
    info_refs: bool,
) -> Response {
    let repo = repo.strip_suffix(".git").unwrap_or(&repo).to_string();

    let Some(user) = authenticate_git(&state, &headers) else {
        return challenge();
    };

    let repo_row = match state.db.repo_by_owner_name(&owner, &repo) {
        Ok(Some(r)) => r,
        Ok(None) => return (StatusCode::NOT_FOUND, "repository not found").into_response(),
        Err(e) => return crate::error::AppError::internal(e).into_response(),
    };

    let needed = match service {
        Service::UploadPack => Role::Read,
        Service::ReceivePack => Role::Write,
    };
    let role = state.db.role_for(repo_row.id, user.id).ok().flatten();
    if !role.is_some_and(|r| r.allows(needed)) {
        return (StatusCode::FORBIDDEN, "insufficient permission").into_response();
    }

    let req = GitRequest {
        owner: &owner,
        repo: &repo,
        service,
        info_refs,
        method: &method,
        uri: &uri,
        headers: &headers,
        remote_user: &user.username,
        body,
    };
    match git_backend::serve(&state, req).await {
        Ok(resp) => resp,
        Err(e) => crate::error::AppError::internal(e).into_response(),
    }
}

// ── web UI ───────────────────────────────────────────────────────────────────

async fn dashboard(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let Some(user) = session_user(&state, &headers) else {
        return Redirect::to("/login").into_response();
    };
    let repos = state.db.repos_for_user(user.id).unwrap_or_default();
    let tokens = state.db.tokens_for_user(user.id).unwrap_or_default();
    let base = &state.config.external_url;

    let mut rows = String::new();
    if repos.is_empty() {
        rows.push_str("<tr><td colspan=\"3\" class=\"muted\">No repositories yet.</td></tr>");
    }
    for r in &repos {
        let url = format!("{base}/{}/{}.git", r.owner, r.name);
        rows.push_str(&format!(
            "<tr><td>{owner}/{name}</td><td>{role}</td><td><code>{url}</code></td></tr>",
            owner = html::escape(&r.owner),
            name = html::escape(&r.name),
            role = r.role.as_str(),
            url = html::escape(&url),
        ));
    }

    let mut token_rows = String::new();
    if tokens.is_empty() {
        token_rows.push_str("<tr><td colspan=\"3\" class=\"muted\">No tokens yet.</td></tr>");
    }
    for t in &tokens {
        token_rows.push_str(&format!(
            "<tr><td>{name}</td><td class=\"muted\">{created}</td>\
<td><form method=\"post\" action=\"/tokens/{id}/delete\"><button>Revoke</button></form></td></tr>",
            name = html::escape(&t.name),
            created = t.created_at,
            id = t.id,
        ));
    }

    let body = format!(
        "{nav}<h1>Tine sync</h1><p class=\"muted\">Signed in as <b>{who}</b>{admin}.</p>\
<h2>Repositories</h2><table><thead><tr><th>Repo</th><th>Role</th><th>Clone URL</th></tr></thead>\
<tbody>{rows}</tbody></table>\
<h2>New repository</h2>\
<form method=\"post\" action=\"/repos\"><input name=\"name\" placeholder=\"home-vault\" required>\
<button>Create</button></form>\
<h2>Personal access tokens</h2>\
<p class=\"muted\">A token is the password git clients (and Tine) use over HTTPS.</p>\
<table><thead><tr><th>Name</th><th>Created</th><th></th></tr></thead><tbody>{token_rows}</tbody></table>\
<form method=\"post\" action=\"/tokens\"><input name=\"name\" placeholder=\"laptop\" required>\
<button>Create token</button></form>",
        nav = html::nav(true),
        who = html::escape(&user.username),
        admin = if user.is_admin { " (admin)" } else { "" },
    );
    Html(html::page("Tine sync", &body)).into_response()
}

async fn login_page(State(state): State<AppState>) -> Response {
    let body = if state.oidc.is_some() {
        format!(
            "{nav}<h1>Sign in</h1><p><a href=\"/oauth/start\"><button>Sign in with Authentik</button></a></p>",
            nav = html::nav(false),
        )
    } else {
        format!(
            "{nav}<h1>Sign in</h1><p class=\"muted\">OIDC is not configured on this server.</p>",
            nav = html::nav(false),
        )
    };
    Html(html::page("Sign in", &body)).into_response()
}

async fn oauth_start(State(state): State<AppState>) -> Response {
    let Some(oidc) = state.oidc.as_ref() else {
        return (StatusCode::NOT_FOUND, "OIDC not configured").into_response();
    };
    let state_token = auth::generate_token();
    let nonce = auth::generate_token();
    let url = oidc.authorize_url(&state_token, &nonce);

    let mut resp = Redirect::to(&url).into_response();
    let secure = if state.secure_cookies() {
        "; Secure"
    } else {
        ""
    };
    for (name, value) in [
        ("tine_sync_oauth_state", state_token),
        ("tine_sync_oauth_nonce", nonce),
    ] {
        let cookie = format!("{name}={value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600{secure}");
        if let Ok(hv) = HeaderValue::from_str(&cookie) {
            resp.headers_mut().append(header::SET_COOKIE, hv);
        }
    }
    resp
}

#[derive(Deserialize)]
struct CallbackParams {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

async fn oauth_callback(
    State(app): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<CallbackParams>,
) -> Response {
    let Some(oidc) = app.oidc.as_ref() else {
        return (StatusCode::NOT_FOUND, "OIDC not configured").into_response();
    };
    if let Some(err) = params.error {
        return (StatusCode::BAD_REQUEST, format!("OIDC error: {err}")).into_response();
    }
    let (Some(code), Some(returned_state)) = (params.code, params.state) else {
        return (StatusCode::BAD_REQUEST, "missing code or state").into_response();
    };
    let Some(expected_state) = cookie_value(&headers, "tine_sync_oauth_state") else {
        return (StatusCode::BAD_REQUEST, "missing state cookie").into_response();
    };
    if returned_state != expected_state {
        return (StatusCode::BAD_REQUEST, "state mismatch").into_response();
    }

    let access_token = match oidc.exchange_code(&code).await {
        Ok(t) => t,
        Err(e) => {
            tracing::warn!(error = %e, "OIDC token exchange failed");
            return (StatusCode::BAD_GATEWAY, "token exchange failed").into_response();
        }
    };
    let info = match oidc.userinfo(&access_token).await {
        Ok(i) => i,
        Err(e) => {
            tracing::warn!(error = %e, "OIDC userinfo failed");
            return (StatusCode::BAD_GATEWAY, "userinfo failed").into_response();
        }
    };

    let username = info
        .preferred_username
        .clone()
        .or_else(|| info.nickname.clone())
        .unwrap_or_default();
    let user = match app.db.upsert_oidc_user(
        &info.sub,
        &username,
        info.email.as_deref(),
        info.name.as_deref(),
    ) {
        Ok(u) => u,
        Err(e) => return crate::error::AppError::internal(e).into_response(),
    };

    // The very first account, or the configured bootstrap username, is admin.
    if app.db.count_users().unwrap_or(0) == 1 {
        let _ = app.db.set_admin(user.id, true);
    } else if let Some(admin) = &app.config.admin_username {
        if &user.username == admin {
            let _ = app.db.set_admin(user.id, true);
        }
    }

    let mut resp = Redirect::to("/").into_response();
    let cookie =
        auth::session_set_cookie(&app.config.session_secret, user.id, app.secure_cookies());
    if let Ok(hv) = HeaderValue::from_str(&cookie) {
        resp.headers_mut().append(header::SET_COOKIE, hv);
    }
    for name in ["tine_sync_oauth_state", "tine_sync_oauth_nonce"] {
        if let Ok(hv) = HeaderValue::from_str(&format!("{name}=; Path=/; HttpOnly; Max-Age=0")) {
            resp.headers_mut().append(header::SET_COOKIE, hv);
        }
    }
    resp
}

async fn logout(State(app): State<AppState>) -> Response {
    let mut resp = Redirect::to("/login").into_response();
    if let Ok(hv) = HeaderValue::from_str(&auth::session_clear_cookie(app.secure_cookies())) {
        resp.headers_mut().append(header::SET_COOKIE, hv);
    }
    resp
}

// ── repo + token management ──────────────────────────────────────────────────

#[derive(Deserialize)]
struct CreateRepoForm {
    name: String,
}

#[derive(Deserialize)]
struct AddMemberForm {
    username: String,
    role: String,
}

#[derive(Deserialize)]
struct CreateTokenForm {
    name: String,
}

async fn init_bare_repo(app: &AppState, path: &std::path::Path) -> anyhow::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    if path.exists() {
        return Ok(());
    }
    let status = tokio::process::Command::new(&app.config.git_bin)
        .arg("init")
        .arg("--bare")
        .arg("--initial-branch=main")
        .arg(path)
        .status()
        .await?;
    if !status.success() {
        anyhow::bail!("git init --bare failed for {}", path.display());
    }
    // `git http-backend` refuses `receive-pack` (push) unless the repo opts in.
    let configured = tokio::process::Command::new(&app.config.git_bin)
        .arg("-C")
        .arg(path)
        .arg("config")
        .arg("http.receivepack")
        .arg("true")
        .status()
        .await?;
    if !configured.success() {
        anyhow::bail!("git config http.receivepack failed for {}", path.display());
    }
    Ok(())
}

async fn create_repo(
    State(app): State<AppState>,
    headers: HeaderMap,
    Form(form): Form<CreateRepoForm>,
) -> Response {
    let Some(user) = session_user(&app, &headers) else {
        return Redirect::to("/login").into_response();
    };
    let name = form.name.trim().to_string();
    if !valid_repo_name(&name) {
        return (StatusCode::BAD_REQUEST, "invalid repository name").into_response();
    }
    let repo = match app.db.create_repo(user.id, &name) {
        Ok(r) => r,
        Err(e) => {
            if e.to_string().contains("UNIQUE") {
                return (
                    StatusCode::CONFLICT,
                    "a repository with that name already exists",
                )
                    .into_response();
            }
            return crate::error::AppError::internal(e).into_response();
        }
    };
    let path = app
        .config
        .repos_dir()
        .join(&user.username)
        .join(format!("{}.git", repo.name));
    if let Err(e) = init_bare_repo(&app, &path).await {
        return crate::error::AppError::internal(e).into_response();
    }
    Redirect::to("/").into_response()
}

/// Resolve `{owner}/{repo}` and require the caller to be an admin on it.
fn repo_admin(
    app: &AppState,
    user: &crate::db::User,
    owner: &str,
    repo: &str,
) -> Result<crate::db::Repo, Response> {
    let repo = repo.strip_suffix(".git").unwrap_or(repo);
    match app.db.repo_by_owner_name(owner, repo) {
        Ok(Some(r)) => {
            let role = app.db.role_for(r.id, user.id).ok().flatten();
            if role == Some(Role::Admin) {
                Ok(r)
            } else {
                Err((StatusCode::FORBIDDEN, "admin role required").into_response())
            }
        }
        Ok(None) => Err((StatusCode::NOT_FOUND, "repository not found").into_response()),
        Err(e) => Err(crate::error::AppError::internal(e).into_response()),
    }
}

async fn add_member(
    State(app): State<AppState>,
    headers: HeaderMap,
    Path((owner, repo)): Path<(String, String)>,
    Form(form): Form<AddMemberForm>,
) -> Response {
    let Some(user) = session_user(&app, &headers) else {
        return Redirect::to("/login").into_response();
    };
    let repo_row = match repo_admin(&app, &user, &owner, &repo) {
        Ok(r) => r,
        Err(resp) => return resp,
    };
    let Some(role) = Role::parse(&form.role) else {
        return (StatusCode::BAD_REQUEST, "invalid role").into_response();
    };
    let target = match app
        .db
        .user_by_username(&form.username.trim().to_lowercase())
    {
        Ok(Some(u)) => u,
        Ok(None) => {
            return (
                StatusCode::BAD_REQUEST,
                "no user with that username (they must sign in once)",
            )
                .into_response();
        }
        Err(e) => return crate::error::AppError::internal(e).into_response(),
    };
    if let Err(e) = app.db.add_member(repo_row.id, target.id, role) {
        return crate::error::AppError::internal(e).into_response();
    }
    Redirect::to("/").into_response()
}

async fn remove_member(
    State(app): State<AppState>,
    headers: HeaderMap,
    Path((owner, repo, username)): Path<(String, String, String)>,
) -> Response {
    let Some(user) = session_user(&app, &headers) else {
        return Redirect::to("/login").into_response();
    };
    let repo_row = match repo_admin(&app, &user, &owner, &repo) {
        Ok(r) => r,
        Err(resp) => return resp,
    };
    if let Ok(Some(target)) = app.db.user_by_username(&username) {
        let _ = app.db.remove_member(repo_row.id, target.id);
    }
    Redirect::to("/").into_response()
}

async fn create_token(
    State(app): State<AppState>,
    headers: HeaderMap,
    Form(form): Form<CreateTokenForm>,
) -> Response {
    let Some(user) = session_user(&app, &headers) else {
        return Redirect::to("/login").into_response();
    };
    let name = form.name.trim();
    if name.is_empty() {
        return (StatusCode::BAD_REQUEST, "token name required").into_response();
    }
    let token = auth::generate_token();
    let hash = match auth::hash_token(&token) {
        Ok(h) => h,
        Err(e) => return crate::error::AppError::internal(e).into_response(),
    };
    if let Err(e) = app.db.create_token(user.id, name, &hash) {
        return crate::error::AppError::internal(e).into_response();
    }
    let body = format!(
        "{nav}<h1>Token created</h1>\
<p>Copy it now — it is shown only once.</p>\
<code class=\"token\">{token}</code>\
<p class=\"muted\">Sign in to git as <b>{who}</b> with this as the password.</p>\
<p><a href=\"/\">Back to dashboard</a></p>",
        nav = html::nav(true),
        token = html::escape(&token),
        who = html::escape(&user.username),
    );
    Html(html::page("Token created", &body)).into_response()
}

async fn delete_token(
    State(app): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<i64>,
) -> Response {
    let Some(user) = session_user(&app, &headers) else {
        return Redirect::to("/login").into_response();
    };
    let _ = app.db.delete_token(user.id, id);
    Redirect::to("/").into_response()
}

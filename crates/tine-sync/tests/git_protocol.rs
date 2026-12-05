//! End-to-end git protocol tests: a real `git` client clones, pushes and pulls
//! against the in-process server, plus the auth and RBAC matrix.

use std::path::Path;
use std::process::Command;
use std::sync::Arc;

use tine_sync::auth;
use tine_sync::config::{Cli, Config};
use tine_sync::db::{Db, Role};
use tine_sync::state::AppState;

struct TestServer {
    host_port: String,
    tmp: tempfile::TempDir,
    db: Db,
    alice_token: String,
}

impl TestServer {
    fn url(&self, user: &str, token: &str) -> String {
        format!("http://{user}:{token}@{}/alice/notes.git", self.host_port)
    }

    fn anon_url(&self) -> String {
        format!("http://{}/alice/notes.git", self.host_port)
    }

    /// Create a fresh user + PAT, returning the token.
    fn add_user_token(&self, username: &str) -> String {
        let user = self
            .db
            .upsert_oidc_user(&format!("sub-{username}"), username, None, None)
            .unwrap();
        let token = auth::generate_token();
        let hash = auth::hash_token(&token).unwrap();
        self.db.create_token(user.id, "test", &hash).unwrap();
        token
    }

    fn repo_id(&self) -> i64 {
        self.db
            .repo_by_owner_name("alice", "notes")
            .unwrap()
            .unwrap()
            .id
    }
}

async fn start() -> TestServer {
    let tmp = tempfile::tempdir().unwrap();
    let data_dir = tmp.path().to_path_buf();
    let cli = Cli {
        listen: "127.0.0.1:0".into(),
        data_dir: data_dir.clone(),
        external_url: "http://127.0.0.1".into(),
        session_secret: Some("test-secret-0123456789abcdef0123456789".into()),
        git_bin: "git".into(),
        max_body: 64 * 1024 * 1024,
        admin_username: None,
        oidc_issuer: None,
        oidc_client_id: None,
        oidc_client_secret: None,
        oidc_redirect_url: None,
        oidc_scopes: "openid".into(),
    };
    let config = Arc::new(Config::from_cli(cli).unwrap());
    std::fs::create_dir_all(config.repos_dir()).unwrap();
    let db = Db::open(&config.db_path()).unwrap();

    let alice = db
        .upsert_oidc_user(
            "sub-alice",
            "alice",
            Some("alice@example.com"),
            Some("Alice"),
        )
        .unwrap();
    let alice_token = auth::generate_token();
    let hash = auth::hash_token(&alice_token).unwrap();
    db.create_token(alice.id, "test", &hash).unwrap();

    db.create_repo(alice.id, "notes").unwrap();
    let path = config.repos_dir().join("alice").join("notes.git");
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    git_ok(&[
        "init",
        "--bare",
        "--initial-branch=main",
        path.to_str().unwrap(),
    ]);
    git_ok(&[
        "-C",
        path.to_str().unwrap(),
        "config",
        "http.receivepack",
        "true",
    ]);

    let state = AppState::new(config, db.clone(), None);
    let app = tine_sync::routes::router(state);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    TestServer {
        host_port: format!("127.0.0.1:{}", addr.port()),
        tmp,
        db,
        alice_token,
    }
}

fn git(args: &[&str]) -> std::process::Output {
    Command::new("git")
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_SYSTEM", "/dev/null")
        .env("GIT_AUTHOR_NAME", "Test")
        .env("GIT_AUTHOR_EMAIL", "test@example.com")
        .env("GIT_COMMITTER_NAME", "Test")
        .env("GIT_COMMITTER_EMAIL", "test@example.com")
        .output()
        .expect("run git")
}

fn git_ok(args: &[&str]) {
    let out = git(args);
    assert!(
        out.status.success(),
        "git {:?} failed:\n{}",
        args,
        String::from_utf8_lossy(&out.stderr)
    );
}

fn commit_file(repo: &Path, name: &str, contents: &str) {
    std::fs::write(repo.join(name), contents).unwrap();
    git_ok(&["-C", repo.to_str().unwrap(), "add", "-A"]);
    git_ok(&["-C", repo.to_str().unwrap(), "commit", "-m", "update"]);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn clone_push_pull_round_trip() {
    let s = start().await;
    let url = s.url("alice", &s.alice_token);

    let work = s.tmp.path().join("work");
    git_ok(&["clone", &url, work.to_str().unwrap()]);
    commit_file(&work, "hello.md", "# hello\n");
    git_ok(&[
        "-C",
        work.to_str().unwrap(),
        "push",
        "origin",
        "HEAD:refs/heads/main",
    ]);

    // A second clone sees the pushed file (server round-trip, not the local copy).
    let work2 = s.tmp.path().join("work2");
    git_ok(&["clone", &url, work2.to_str().unwrap()]);
    assert_eq!(
        std::fs::read_to_string(work2.join("hello.md")).unwrap(),
        "# hello\n"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn anonymous_is_challenged() {
    let s = start().await;
    let dest = s.tmp.path().join("anon");
    let out = git(&["clone", &s.anon_url(), dest.to_str().unwrap()]);
    assert!(!out.status.success(), "anonymous clone must fail");
    let err = String::from_utf8_lossy(&out.stderr).to_lowercase();
    assert!(
        err.contains("401") || err.contains("authentication") || err.contains("could not read"),
        "unexpected stderr: {err}"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn wrong_token_is_rejected() {
    let s = start().await;
    let dest = s.tmp.path().join("bad");
    let out = git(&[
        "clone",
        &s.url("alice", "tine_deadbeef"),
        dest.to_str().unwrap(),
    ]);
    assert!(!out.status.success(), "a bad token must be rejected");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn read_only_member_can_clone_but_not_push() {
    let s = start().await;
    let bob_token = s.add_user_token("bob");
    let bob = s.db.user_by_username("bob").unwrap().unwrap();
    s.db.add_member(s.repo_id(), bob.id, Role::Read).unwrap();

    let url = s.url("bob", &bob_token);
    let work = s.tmp.path().join("bob-work");
    git_ok(&["clone", &url, work.to_str().unwrap()]); // read is allowed
    commit_file(&work, "bob.md", "hi\n");

    let out = git(&[
        "-C",
        work.to_str().unwrap(),
        "push",
        "origin",
        "HEAD:refs/heads/main",
    ]);
    assert!(
        !out.status.success(),
        "a read-only member must not be able to push"
    );
    let err = String::from_utf8_lossy(&out.stderr).to_lowercase();
    assert!(
        err.contains("403") || err.contains("forbidden") || err.contains("denied"),
        "unexpected stderr: {err}"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn write_member_can_push() {
    let s = start().await;
    let carol_token = s.add_user_token("carol");
    let carol = s.db.user_by_username("carol").unwrap().unwrap();
    s.db.add_member(s.repo_id(), carol.id, Role::Write).unwrap();

    let url = s.url("carol", &carol_token);
    let work = s.tmp.path().join("carol-work");
    git_ok(&["clone", &url, work.to_str().unwrap()]);
    commit_file(&work, "carol.md", "hi\n");
    git_ok(&[
        "-C",
        work.to_str().unwrap(),
        "push",
        "origin",
        "HEAD:refs/heads/main",
    ]);
}

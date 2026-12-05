//! SQLite storage: users, personal access tokens, repositories, memberships.
//!
//! One connection behind a mutex — every query here is sub-millisecond, and a
//! household-sized server never contends for it.

use std::path::Path;
use std::sync::{Arc, Mutex};

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Read,
    Write,
    Admin,
}

impl Role {
    pub fn parse(s: &str) -> Option<Role> {
        match s.to_ascii_lowercase().as_str() {
            "read" => Some(Role::Read),
            "write" => Some(Role::Write),
            "admin" => Some(Role::Admin),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Role::Read => "read",
            Role::Write => "write",
            Role::Admin => "admin",
        }
    }

    fn rank(self) -> u8 {
        match self {
            Role::Read => 1,
            Role::Write => 2,
            Role::Admin => 3,
        }
    }

    /// Does holding `self` grant at least `needed`?
    pub fn allows(self, needed: Role) -> bool {
        self.rank() >= needed.rank()
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct User {
    pub id: i64,
    pub username: String,
    pub email: Option<String>,
    pub display_name: Option<String>,
    pub is_admin: bool,
}

#[derive(Clone, Debug)]
#[allow(dead_code)] // owner_id/owner_username are read by future UI paths
pub struct Repo {
    pub id: i64,
    pub owner_id: i64,
    pub owner_username: String,
    pub name: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct RepoSummary {
    pub id: i64,
    pub owner: String,
    pub name: String,
    pub role: Role,
}

#[derive(Clone, Debug, Serialize)]
pub struct TokenRow {
    pub id: i64,
    pub name: String,
    pub created_at: i64,
    pub last_used_at: Option<i64>,
}

#[derive(Clone)]
pub struct Db {
    conn: Arc<Mutex<Connection>>,
}

pub fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

impl Db {
    pub fn open(path: &Path) -> anyhow::Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA foreign_keys=ON;
             PRAGMA busy_timeout=5000;",
        )?;
        conn.execute_batch(MIGRATIONS)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    fn with<T>(&self, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> anyhow::Result<T> {
        let conn = self.conn.lock().expect("db mutex");
        Ok(f(&conn)?)
    }

    // ── Users ───────────────────────────────────────────────────────────────

    /// Create-or-update a user from an OIDC identity (JIT provisioning).
    pub fn upsert_oidc_user(
        &self,
        sub: &str,
        username: &str,
        email: Option<&str>,
        display_name: Option<&str>,
    ) -> anyhow::Result<User> {
        let username = sanitize_username(username, email);
        let id = self.with(|c| {
            // Only insert when this OIDC subject is new; the username is fixed
            // at first login so it stays a stable clone URL segment.
            c.execute(
                "INSERT INTO users (username, email, display_name, oidc_sub, is_admin, created_at)
                 VALUES (?1, ?2, ?3, ?4, 0, ?5)
                 ON CONFLICT(oidc_sub) DO UPDATE SET
                     email = excluded.email,
                     display_name = excluded.display_name",
                params![username, email, display_name, sub, now()],
            )?;
            c.query_row(
                "SELECT id FROM users WHERE oidc_sub = ?1",
                params![sub],
                |r| r.get(0),
            )
        })?;
        Ok(self.user_by_id(id)?.expect("just upserted"))
    }

    pub fn user_by_id(&self, id: i64) -> anyhow::Result<Option<User>> {
        self.with(|c| {
            c.query_row(
                "SELECT id, username, email, display_name, is_admin FROM users WHERE id = ?1",
                params![id],
                row_to_user,
            )
            .optional()
        })
    }

    pub fn user_by_username(&self, username: &str) -> anyhow::Result<Option<User>> {
        self.with(|c| {
            c.query_row(
                "SELECT id, username, email, display_name, is_admin FROM users WHERE username = ?1",
                params![username],
                row_to_user,
            )
            .optional()
        })
    }

    pub fn set_admin(&self, user_id: i64, is_admin: bool) -> anyhow::Result<()> {
        self.with(|c| {
            c.execute(
                "UPDATE users SET is_admin = ?2 WHERE id = ?1",
                params![user_id, is_admin as i64],
            )
            .map(|_| ())
        })
    }

    pub fn count_users(&self) -> anyhow::Result<i64> {
        self.with(|c| c.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0)))
    }

    // ── Tokens (personal access tokens for the git transport) ────────────────

    pub fn create_token(&self, user_id: i64, name: &str, token_hash: &str) -> anyhow::Result<i64> {
        self.with(|c| {
            c.execute(
                "INSERT INTO tokens (user_id, name, token_hash, created_at)
                 VALUES (?1, ?2, ?3, ?4)",
                params![user_id, name, token_hash, now()],
            )?;
            Ok(c.last_insert_rowid())
        })
    }

    /// (id, argon2 hash) pairs for a user — used to verify a presented PAT.
    pub fn token_hashes(&self, user_id: i64) -> anyhow::Result<Vec<(i64, String)>> {
        self.with(|c| {
            let mut stmt = c.prepare("SELECT id, token_hash FROM tokens WHERE user_id = ?1")?;
            let rows = stmt.query_map(params![user_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
            rows.collect()
        })
    }

    pub fn touch_token(&self, token_id: i64) -> anyhow::Result<()> {
        self.with(|c| {
            c.execute(
                "UPDATE tokens SET last_used_at = ?2 WHERE id = ?1",
                params![token_id, now()],
            )
            .map(|_| ())
        })
    }

    pub fn tokens_for_user(&self, user_id: i64) -> anyhow::Result<Vec<TokenRow>> {
        self.with(|c| {
            let mut stmt = c.prepare(
                "SELECT id, name, created_at, last_used_at FROM tokens
                 WHERE user_id = ?1 ORDER BY id DESC",
            )?;
            let rows = stmt.query_map(params![user_id], |r| {
                Ok(TokenRow {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    created_at: r.get(2)?,
                    last_used_at: r.get(3)?,
                })
            })?;
            rows.collect()
        })
    }

    pub fn delete_token(&self, user_id: i64, token_id: i64) -> anyhow::Result<bool> {
        self.with(|c| {
            c.execute(
                "DELETE FROM tokens WHERE id = ?1 AND user_id = ?2",
                params![token_id, user_id],
            )
            .map(|n| n > 0)
        })
    }

    // ── Repositories ─────────────────────────────────────────────────────────

    pub fn create_repo(&self, owner_id: i64, name: &str) -> anyhow::Result<Repo> {
        let id = self.with(|c| {
            c.execute(
                "INSERT INTO repos (owner_id, name, created_at) VALUES (?1, ?2, ?3)",
                params![owner_id, name, now()],
            )?;
            Ok(c.last_insert_rowid())
        })?;
        Ok(self.repo_by_id(id)?.expect("just inserted"))
    }

    pub fn repo_by_id(&self, id: i64) -> anyhow::Result<Option<Repo>> {
        self.with(|c| {
            c.query_row(
                "SELECT r.id, r.owner_id, u.username, r.name
                 FROM repos r JOIN users u ON u.id = r.owner_id
                 WHERE r.id = ?1",
                params![id],
                row_to_repo,
            )
            .optional()
        })
    }

    pub fn repo_by_owner_name(
        &self,
        owner_username: &str,
        name: &str,
    ) -> anyhow::Result<Option<Repo>> {
        self.with(|c| {
            c.query_row(
                "SELECT r.id, r.owner_id, u.username, r.name
                 FROM repos r JOIN users u ON u.id = r.owner_id
                 WHERE u.username = ?1 AND r.name = ?2",
                params![owner_username, name],
                row_to_repo,
            )
            .optional()
        })
    }

    /// Repositories the user can at least read, with the effective role.
    pub fn repos_for_user(&self, user_id: i64) -> anyhow::Result<Vec<RepoSummary>> {
        self.with(|c| {
            let mut stmt = c.prepare(
                "SELECT r.id, u.username, r.name,
                        CASE WHEN r.owner_id = ?1 THEN 'admin'
                             ELSE COALESCE(m.role, '') END AS role
                 FROM repos r
                 JOIN users u ON u.id = r.owner_id
                 LEFT JOIN members m ON m.repo_id = r.id AND m.user_id = ?1
                 WHERE r.owner_id = ?1 OR m.user_id = ?1
                 ORDER BY u.username, r.name",
            )?;
            let rows = stmt.query_map(params![user_id], |r| {
                let role: String = r.get(3)?;
                Ok(RepoSummary {
                    id: r.get(0)?,
                    owner: r.get(1)?,
                    name: r.get(2)?,
                    role: Role::parse(&role).unwrap_or(Role::Read),
                })
            })?;
            rows.collect()
        })
    }

    /// The role a user holds on a repo, if any (owner is always `Admin`).
    pub fn role_for(&self, repo_id: i64, user_id: i64) -> anyhow::Result<Option<Role>> {
        self.with(|c| {
            let owner: Option<i64> = c
                .query_row(
                    "SELECT owner_id FROM repos WHERE id = ?1",
                    params![repo_id],
                    |r| r.get(0),
                )
                .optional()?;
            match owner {
                None => Ok(None),
                Some(o) if o == user_id => Ok(Some(Role::Admin)),
                Some(_) => {
                    let role: Option<String> = c
                        .query_row(
                            "SELECT role FROM members WHERE repo_id = ?1 AND user_id = ?2",
                            params![repo_id, user_id],
                            |r| r.get(0),
                        )
                        .optional()?;
                    Ok(role.as_deref().and_then(Role::parse))
                }
            }
        })
    }

    pub fn add_member(&self, repo_id: i64, user_id: i64, role: Role) -> anyhow::Result<()> {
        self.with(|c| {
            c.execute(
                "INSERT INTO members (repo_id, user_id, role) VALUES (?1, ?2, ?3)
                 ON CONFLICT(repo_id, user_id) DO UPDATE SET role = excluded.role",
                params![repo_id, user_id, role.as_str()],
            )
            .map(|_| ())
        })
    }

    pub fn remove_member(&self, repo_id: i64, user_id: i64) -> anyhow::Result<()> {
        self.with(|c| {
            c.execute(
                "DELETE FROM members WHERE repo_id = ?1 AND user_id = ?2",
                params![repo_id, user_id],
            )
            .map(|_| ())
        })
    }

    #[allow(dead_code)] // surfaced in the members UI once it lands
    pub fn list_members(&self, repo_id: i64) -> anyhow::Result<Vec<(User, Role)>> {
        self.with(|c| {
            let mut stmt = c.prepare(
                "SELECT u.id, u.username, u.email, u.display_name, u.is_admin, m.role
                 FROM members m JOIN users u ON u.id = m.user_id
                 WHERE m.repo_id = ?1 ORDER BY u.username",
            )?;
            let rows = stmt.query_map(params![repo_id], |r| {
                let user = User {
                    id: r.get(0)?,
                    username: r.get(1)?,
                    email: r.get(2)?,
                    display_name: r.get(3)?,
                    is_admin: r.get::<_, i64>(4)? != 0,
                };
                let role: String = r.get(5)?;
                Ok((user, Role::parse(&role).unwrap_or(Role::Read)))
            })?;
            rows.collect()
        })
    }
}

fn row_to_user(r: &rusqlite::Row<'_>) -> rusqlite::Result<User> {
    Ok(User {
        id: r.get(0)?,
        username: r.get(1)?,
        email: r.get(2)?,
        display_name: r.get(3)?,
        is_admin: r.get::<_, i64>(4)? != 0,
    })
}

fn row_to_repo(r: &rusqlite::Row<'_>) -> rusqlite::Result<Repo> {
    Ok(Repo {
        id: r.get(0)?,
        owner_id: r.get(1)?,
        owner_username: r.get(2)?,
        name: r.get(3)?,
    })
}

/// Lowercase, `[a-z0-9-_]` only, non-empty. Prefers the OIDC username, else the
/// email local-part, else `user`.
pub fn sanitize_username(raw: &str, email: Option<&str>) -> String {
    let base = if !raw.trim().is_empty() {
        raw
    } else if let Some(e) = email {
        e.split('@').next().unwrap_or("user")
    } else {
        "user"
    };
    let mut out: String = base
        .trim()
        .to_lowercase()
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '-'
            }
        })
        .collect();
    out.truncate(48);
    let out = out.trim_matches('-').to_string();
    if out.is_empty() {
        "user".to_string()
    } else {
        out
    }
}

/// Repository name validation: `[A-Za-z0-9._-]`, no leading dot, no `..`.
pub fn valid_repo_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && !name.starts_with('.')
        && !name.contains("..")
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

const MIGRATIONS: &str = "
CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE,
    email         TEXT,
    display_name  TEXT,
    oidc_sub      TEXT UNIQUE,
    is_admin      INTEGER NOT NULL DEFAULT 0,
    created_at    INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tokens (
    id            INTEGER PRIMARY KEY,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    token_hash    TEXT NOT NULL,
    created_at    INTEGER NOT NULL,
    last_used_at  INTEGER
);
CREATE TABLE IF NOT EXISTS repos (
    id            INTEGER PRIMARY KEY,
    owner_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    created_at    INTEGER NOT NULL,
    UNIQUE(owner_id, name)
);
CREATE TABLE IF NOT EXISTS members (
    repo_id       INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role          TEXT NOT NULL,
    PRIMARY KEY (repo_id, user_id)
);
";

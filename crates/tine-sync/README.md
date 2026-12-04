# tine-sync

A small self-hosted **git sync server** for [Tine](https://tine.page/), written
in Rust. Tine's native sync (ADR 0078) speaks git smart-HTTP over HTTPS with a
token, so this server is a git host: it authorizes, then hands the pack protocol
to `git http-backend`.

* **git transport** — HTTP Basic `username:personal-access-token` (the credential
  Tine stores and sends). Endpoints: `GET …/info/refs?service=…` and
  `POST …/git-{upload,receive}-pack`.
* **web UI** — OIDC sign-in (Authentik) to create repositories, issue tokens and
  grant collaborators. Server-rendered; no JS build.
* **RBAC** — per-repository roles: `read` (clone/fetch), `write` (push), `admin`
  (manage). The repository owner is always `admin`.
* **storage** — one bare git repository per graph under `<data>/repos/<owner>/<name>.git`,
  plus a SQLite database for users/tokens/repos/members.

## Configuration (environment)

| Variable | Default | Meaning |
| --- | --- | --- |
| `TINE_SYNC_LISTEN` | `0.0.0.0:8080` | listen address |
| `TINE_SYNC_DATA_DIR` | `/data` | repos + SQLite live here |
| `TINE_SYNC_EXTERNAL_URL` | `http://localhost:8080` | public base URL (OIDC redirect, clone URLs) |
| `TINE_SYNC_SESSION_SECRET` | — (required) | signs web session cookies (`openssl rand -hex 32`) |
| `TINE_SYNC_GIT_BIN` | `git` | git binary |
| `TINE_SYNC_MAX_BODY` | `1073741824` | max git push body (bytes) |
| `TINE_SYNC_ADMIN_USERNAME` | — | username promoted to instance admin |
| `TINE_SYNC_OIDC_ISSUER` | — | Authentik application URL (e.g. `https://auth…/application/o/tine-sync/`) |
| `TINE_SYNC_OIDC_CLIENT_ID` / `_SECRET` | — | OIDC client credentials |
| `TINE_SYNC_OIDC_REDIRECT_URL` | `<external_url>/oauth/callback` | override redirect URI |

OIDC is optional: without it the git transport still works (tokens are created by
hand); only the web sign-in is disabled.

## Connecting Tine

1. Sign in to the web UI (OIDC) and create a repository, e.g. `alice/home-vault`.
2. Create a personal access token.
3. In Tine: **Settings → Graph → Git**, set the remote to
   `https://<host>/alice/home-vault.git` and sign in with `alice` + the token.
4. Enable *Commit and sync automatically*.

## Build

```
docker build -f crates/tine-sync/Dockerfile -t <registry>/tine/tine:dev .
```

CI (`.gitlab-ci.yml`) builds and pushes to the GitLab registry on every branch.

## Authentik setup

Create an **OIDC provider + application** in Authentik:

* redirect URI: `https://<host>/oauth/callback`
* scopes: `openid`, `email`, `profile`
* client type: confidential

then set `TINE_SYNC_OIDC_ISSUER` to the application URL and the client id/secret.

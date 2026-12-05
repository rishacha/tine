//! Authentication primitives shared by the git transport and the web UI.
//!
//! * Personal access tokens (PATs) — argon2-hashed at rest, presented by git
//!   clients as HTTP Basic `username:token`.
//! * Web sessions — a signed cookie (`user_id.expiry.hmac`) for the admin UI.

use axum::http::HeaderMap;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use hmac::{Hmac, Mac};
use sha2::Sha256;

type HmacSha256 = Hmac<Sha256>;

pub const TOKEN_PREFIX: &str = "tine_";
const SESSION_TTL_SECS: i64 = 60 * 60 * 24 * 14; // 14 days

/// A fresh personal access token (`tine_<64 hex>`).
pub fn generate_token() -> String {
    let mut bytes = [0u8; 32];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut bytes);
    format!("{TOKEN_PREFIX}{}", hex::encode(bytes))
}

/// argon2 hash of a token, for storage. Never store the token itself.
pub fn hash_token(token: &str) -> anyhow::Result<String> {
    use argon2::password_hash::{PasswordHasher, SaltString};
    use argon2::Argon2;
    let mut salt_bytes = [0u8; 16];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut salt_bytes);
    let salt = SaltString::encode_b64(&salt_bytes).map_err(|e| anyhow::anyhow!("salt: {e}"))?;
    let hash = Argon2::default()
        .hash_password(token.as_bytes(), &salt)
        .map_err(|e| anyhow::anyhow!("hash: {e}"))?
        .to_string();
    Ok(hash)
}

/// Constant-time-ish verification of a presented token against a stored hash.
pub fn verify_token(token: &str, stored_hash: &str) -> bool {
    use argon2::password_hash::{PasswordHash, PasswordVerifier};
    use argon2::Argon2;
    match PasswordHash::new(stored_hash) {
        Ok(parsed) => Argon2::default()
            .verify_password(token.as_bytes(), &parsed)
            .is_ok(),
        Err(_) => false,
    }
}

/// `(username, token)` from an `Authorization: Basic ...` header.
pub fn basic_credentials(headers: &HeaderMap) -> Option<(String, String)> {
    let value = headers
        .get(axum::http::header::AUTHORIZATION)?
        .to_str()
        .ok()?;
    let encoded = value
        .strip_prefix("Basic ")
        .or_else(|| value.strip_prefix("basic "))?;
    let decoded = STANDARD.decode(encoded.trim()).ok()?;
    let text = String::from_utf8(decoded).ok()?;
    let (user, pass) = text.split_once(':')?;
    Some((user.to_string(), pass.to_string()))
}

// ── Web session cookie ───────────────────────────────────────────────────────

fn hmac_hex(secret: &[u8], message: &str) -> String {
    let mut mac = HmacSha256::new_from_slice(secret).expect("hmac key");
    mac.update(message.as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

/// Signed session cookie value for `user_id`.
pub fn sign_session(secret: &[u8], user_id: i64) -> String {
    let expiry = crate::db::now() + SESSION_TTL_SECS;
    let payload = format!("{user_id}.{expiry}");
    let sig = hmac_hex(secret, &payload);
    format!("{payload}.{sig}")
}

/// The `user_id` from a valid, unexpired session cookie, else `None`.
pub fn verify_session(secret: &[u8], value: &str) -> Option<i64> {
    let mut parts = value.split('.');
    let user_id: i64 = parts.next()?.parse().ok()?;
    let expiry: i64 = parts.next()?.parse().ok()?;
    let sig = parts.next()?;
    if parts.next().is_some() {
        return None;
    }
    let expected = hmac_hex(secret, &format!("{user_id}.{expiry}"));
    // Length-checked equality on hex strings (both are lowercase hex).
    if !constant_time_eq(sig.as_bytes(), expected.as_bytes()) {
        return None;
    }
    if crate::db::now() > expiry {
        return None;
    }
    Some(user_id)
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b) {
        diff |= x ^ y;
    }
    diff == 0
}

pub const SESSION_COOKIE: &str = "tine_sync_session";

/// Build the `Set-Cookie` value for a logged-in session.
pub fn session_set_cookie(secret: &[u8], user_id: i64, secure: bool) -> String {
    let value = sign_session(secret, user_id);
    let mut cookie = format!(
        "{SESSION_COOKIE}={value}; Path=/; HttpOnly; SameSite=Lax; Max-Age={SESSION_TTL_SECS}"
    );
    if secure {
        cookie.push_str("; Secure");
    }
    cookie
}

/// The `Set-Cookie` value that clears the session.
pub fn session_clear_cookie(secure: bool) -> String {
    let mut cookie = format!("{SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    if secure {
        cookie.push_str("; Secure");
    }
    cookie
}

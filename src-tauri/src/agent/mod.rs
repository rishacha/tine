//! The built-in agent's Rust half — every piece of authority lives here (ADR 0081).
//!
//! Slice 1 ships the **model transport only**: a flagged-off feature, a secret
//! read from the environment, and one HTTP stream per model call that emits
//! normalized deltas to the window that asked. No tools, no writes, nothing that
//! touches the graph.
//!
//! The split inside this module is deliberate:
//!
//! * [`protocol`] — the wire types and the one provider stream's normalization.
//! * [`openrouter`] — SSE framing and refusals before the stream. Pure functions,
//!   because these are the rules the provider's format imposes on us.
//! * [`stream`] — the async driver and the registry of in-flight calls.
//!
//! What is *not* here: the SDK loop (it runs in a webview worker), the tool
//! implementations (Phase 2), the secret store and the settings UI (Slice 4).

pub(crate) mod history;
pub(crate) mod models;
mod openrouter;
mod protocol;
mod secrets;
mod stream;
pub(crate) mod tools;
pub(crate) mod usage;

use serde::Serialize;

pub(crate) use protocol::ModelRequest;

/// The Settings → Experimental → Agent flag. Off by default, and the frontend
/// asks before it imports any agent code.
pub(crate) const ENABLED_KEY: &str = "agent_enabled";

/// The model a run uses unless the caller names another.
pub(crate) const MODEL_KEY: &str = "agent_openrouter_model";

/// OpenRouter's router: it picks a capable model, so the feature works before the
/// model picker exists (Slice 4 makes this a real choice).
pub(crate) const DEFAULT_MODEL: &str = "openrouter/auto";

/// Development and CI fallback for the key. A key set in the app (Settings → Agent)
/// always wins, so a leftover environment variable cannot silently shadow what the
/// user just pasted.
pub(crate) const KEY_ENV: &str = "TINE_OPENROUTER_KEY";

/// The longest key Tine stores. No provider key comes near this; a longer value is
/// a paste accident, and storing it would only fail later inside a request.
const MAX_KEY_LEN: usize = 512;

/// Which key a run uses.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum KeySource {
    /// Set in the app and kept by [`secrets::SecretStore`].
    Store,
    /// The [`KEY_ENV`] environment variable (development, CI).
    Environment,
}

/// A resolved key: the secret, and where it came from.
pub(crate) struct ResolvedKey {
    pub(crate) secret: String,
    pub(crate) source: KeySource,
}

/// Whether the agent may run, with what, and where its key stands.
///
/// The first call the frontend makes: when the flag is off, no agent chunk is ever
/// imported. It never fails — a store that cannot be read is reported in
/// `key_error` rather than thrown, because the UI must render something either way.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FeatureState {
    pub(crate) enabled: bool,
    /// A usable key exists (from either source), so the UI can explain why a run
    /// cannot start rather than surfacing a failure from inside a request.
    pub(crate) has_key: bool,
    pub(crate) model: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) key_source: Option<KeySource>,
    /// A hint that identifies the key without being one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) key_hint: Option<String>,
    /// Where a *stored* key lives, so the UI can say "Keychain" or "app-data file".
    /// Absent when no store could be opened at all.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) backend: Option<secrets::Backend>,
    /// Why a stored key could not be read (a locked keychain, an unreadable file).
    /// Present so the UI never says "no key set" when the truth is "cannot tell".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) key_error: Option<String>,
}

/// Trim a key and reject a blank one. Separated from the resolution below so the
/// rule is testable without a keychain or the process environment.
fn normalize_key(raw: Option<String>) -> Option<String> {
    raw.map(|key| key.trim().to_string())
        .filter(|key| !key.is_empty())
}

/// The key a run uses: the app's store first, then the environment.
pub(crate) fn resolve_key(
    stored: Option<String>,
    environment: Option<String>,
) -> Option<ResolvedKey> {
    if let Some(secret) = normalize_key(stored) {
        return Some(ResolvedKey {
            secret,
            source: KeySource::Store,
        });
    }
    normalize_key(environment).map(|secret| ResolvedKey {
        secret,
        source: KeySource::Environment,
    })
}

/// The key from the environment, when one is set for development or CI.
pub(crate) fn environment_key() -> Option<String> {
    normalize_key(std::env::var(KEY_ENV).ok())
}

/// Clean and validate a key the user pasted.
///
/// The provider is the authority on whether a key *works* (a wrong one surfaces as
/// an auth failure on the first run, which the loop reports). This only refuses what
/// could not be a key at all.
fn clean_key(key: &str) -> Result<&str, String> {
    let key = key.trim();
    if key.is_empty() {
        return Err("The key is empty".to_string());
    }
    if key.len() > MAX_KEY_LEN {
        return Err(format!("That key is longer than {MAX_KEY_LEN} characters"));
    }
    if key.chars().any(char::is_whitespace) {
        return Err("The key contains whitespace; paste it as one line".to_string());
    }
    Ok(key)
}

/// Read the stored key, keeping "none set" and "cannot read" apart.
///
/// The distinction is load-bearing: a *locked keychain* must not be reported as "no
/// key", or the user would paste a second key on top of one that is only
/// temporarily unreadable. Shared with the account-usage command (`agent/usage.rs`),
/// which resolves the same key a model call does.
pub(crate) fn stored_key(
    app: &tauri::AppHandle,
) -> Result<(Option<String>, Option<secrets::Backend>), String> {
    let store = secrets::SecretStore::open(app)?;
    let backend = store.backend();
    Ok((store.get(secrets::OPENROUTER_KEY)?, Some(backend)))
}

/// The feature's state. Deliberately cheap, and never a side effect.
///
/// It reads the credential store, which is slow and — on macOS, for an item another
/// build created — can prompt. So it runs off the UI thread, like every other slow
/// read (`state.rs::off_ui`, L7s4-03).
#[tauri::command]
pub(crate) async fn agent_feature_state(app: tauri::AppHandle) -> FeatureState {
    let handle = app.clone();
    match crate::state::off_ui(move || Ok(feature_state(&handle))).await {
        Ok(state) => state,
        // Unreachable: the work cannot fail, so this only happens if the blocking
        // pool itself panicked. Answering on the calling thread beats answering
        // nothing, and it is still the same state.
        Err(_) => feature_state(&app),
    }
}

/// The state, for the command above and for the secret store's own mutators.
pub(crate) fn feature_state(app: &tauri::AppHandle) -> FeatureState {
    let (stored, backend, key_error) = match stored_key(app) {
        Ok((stored, backend)) => (stored, backend, None),
        Err(error) => (None, None, Some(error)),
    };
    let resolved = resolve_key(stored, environment_key());
    FeatureState {
        enabled: crate::settings::device_bool(app, ENABLED_KEY, false),
        has_key: resolved.is_some(),
        model: crate::settings::get_app_string(
            MODEL_KEY.to_string(),
            DEFAULT_MODEL.to_string(),
            app.clone(),
        ),
        key_source: resolved.as_ref().map(|key| key.source),
        key_hint: resolved.as_ref().map(|key| secrets::mask(&key.secret)),
        backend,
        key_error,
    }
}

/// Start one model call and stream it to the calling window. Returns the stream
/// id to abort with.
///
/// Every refusal a run can hit before any request exists is decided here, in
/// Rust: the flag, the key and the model. The frontend's checks are for the UI's
/// benefit, not authority.
#[tauri::command]
pub(crate) async fn agent_model_start(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    request: ModelRequest,
) -> Result<String, String> {
    let label = window.label().to_string();
    // Resolving the key reaches the credential store, which can be slow (and can
    // prompt), so the whole decision runs off the UI thread.
    crate::state::off_ui(move || start_model(&app, &label, request)).await
}

/// The run-start decision, on its own so it can run off the UI thread.
fn start_model(
    app: &tauri::AppHandle,
    window_label: &str,
    request: ModelRequest,
) -> Result<String, String> {
    if !crate::settings::device_bool(app, ENABLED_KEY, false) {
        return Err("The agent is turned off (Settings → Experimental → Agent)".to_string());
    }
    if request.model.trim().is_empty() {
        return Err("No model is configured for the agent".to_string());
    }
    // A store we cannot read is a real refusal, not "no key": the user may have a
    // key that this session temporarily cannot see (a locked keychain).
    let stored = match stored_key(app) {
        Ok((stored, _)) => stored,
        Err(error) => return Err(error),
    };
    let Some(key) = resolve_key(stored, environment_key()) else {
        return Err(format!(
            "No OpenRouter key is configured; add one in Settings → Agent ({KEY_ENV} also works)"
        ));
    };
    Ok(stream::start(app, window_label, request, key.secret))
}

/// Abort an in-flight model call. `false` means it had already finished, which is
/// what a cancel racing the end of a stream looks like.
#[tauri::command]
pub(crate) fn agent_model_abort(stream_id: String) -> bool {
    stream::abort(&stream_id)
}

/// Store the OpenRouter key.
///
/// The value is never echoed back: the reply is the feature state, which carries a
/// mask at most. Nothing here logs the key, and the only place it is written is the
/// store the previous call opened.
#[tauri::command]
pub(crate) async fn agent_secret_set(
    app: tauri::AppHandle,
    key: String,
) -> Result<FeatureState, String> {
    // Storing a secret is I/O against the OS credential store (or the owner-only
    // file), so it belongs off the UI thread.
    crate::state::off_ui(move || {
        let key = clean_key(&key)?.to_string();
        secrets::SecretStore::open(&app)?.set(secrets::OPENROUTER_KEY, &key)?;
        Ok(feature_state(&app))
    })
    .await
}

/// Forget the stored key.
///
/// A key in the environment is deliberately untouched: it is not Tine's to remove,
/// and the state the reply carries says which source is now in use.
#[tauri::command]
pub(crate) async fn agent_secret_clear(app: tauri::AppHandle) -> Result<FeatureState, String> {
    crate::state::off_ui(move || {
        secrets::SecretStore::open(&app)?.delete(secrets::OPENROUTER_KEY)?;
        Ok(feature_state(&app))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_is_trimmed_and_a_blank_one_is_no_key_at_all() {
        assert_eq!(normalize_key(None), None);
        assert_eq!(normalize_key(Some("   ".to_string())), None);
        assert_eq!(normalize_key(Some("".to_string())), None);
        assert_eq!(
            normalize_key(Some("  sk-or-v1-abc \n".to_string())),
            Some("sk-or-v1-abc".to_string())
        );
    }

    #[test]
    fn the_store_wins_over_a_leftover_environment_variable() {
        // A key pasted into Settings must not be shadowed by an old export.
        let resolved = resolve_key(
            Some("sk-or-v1-stored".to_string()),
            Some("sk-or-v1-env".to_string()),
        )
        .unwrap();
        assert_eq!(resolved.secret, "sk-or-v1-stored");
        assert_eq!(resolved.source, KeySource::Store);

        let resolved = resolve_key(None, Some("sk-or-v1-env".to_string())).unwrap();
        assert_eq!(resolved.secret, "sk-or-v1-env");
        assert_eq!(resolved.source, KeySource::Environment);
    }

    #[test]
    fn a_blank_key_from_either_source_counts_as_none() {
        assert!(resolve_key(None, None).is_none());
        assert!(resolve_key(Some("  ".to_string()), Some("\n".to_string())).is_none());
        // A blank stored value falls through to a usable environment key.
        let resolved = resolve_key(Some(String::new()), Some("sk-or-v1-env".to_string())).unwrap();
        assert_eq!(resolved.source, KeySource::Environment);
    }

    #[test]
    fn a_pasted_key_is_cleaned() {
        assert_eq!(clean_key("  sk-or-v1-abc\n").unwrap(), "sk-or-v1-abc");
    }

    #[test]
    fn what_could_not_be_a_key_is_refused_before_anything_is_stored() {
        assert!(clean_key("").is_err());
        assert!(clean_key("   ").is_err());
        // A wrapped paste is a mistake, not a key.
        assert!(clean_key("sk-or-v1-abc\nsk-or-v1-def").is_err());
        assert!(clean_key(&"x".repeat(MAX_KEY_LEN + 1)).is_err());
        assert!(clean_key(&"x".repeat(MAX_KEY_LEN)).is_ok());
    }

    #[test]
    fn feature_state_serializes_the_names_the_frontend_reads() {
        let state = FeatureState {
            enabled: true,
            has_key: true,
            model: DEFAULT_MODEL.to_string(),
            key_source: Some(KeySource::Store),
            key_hint: Some("sk-o…cdef".to_string()),
            backend: Some(secrets::Backend::OsVault),
            key_error: None,
        };
        let json = serde_json::to_value(&state).unwrap();
        assert_eq!(json["enabled"], serde_json::json!(true));
        assert_eq!(json["hasKey"], serde_json::json!(true));
        assert_eq!(json["model"], serde_json::json!(DEFAULT_MODEL));
        assert_eq!(json["keySource"], serde_json::json!("store"));
        assert_eq!(json["keyHint"], serde_json::json!("sk-o…cdef"));
        assert_eq!(json["backend"], serde_json::json!("os-vault"));
        assert!(json.get("has_key").is_none(), "wire names are camelCase");
        // An absent error is absent, not null: the UI checks for a value.
        assert!(json.get("keyError").is_none());
    }

    #[test]
    fn the_settings_keys_names_and_default_model_are_contract() {
        // These strings are a contract with the settings UI, the contract doc and
        // the sync design; renaming one silently would orphan a user's preference or
        // a shipped secret envelope.
        assert_eq!(ENABLED_KEY, "agent_enabled");
        assert_eq!(MODEL_KEY, "agent_openrouter_model");
        assert_eq!(DEFAULT_MODEL, "openrouter/auto");
        assert_eq!(KEY_ENV, "TINE_OPENROUTER_KEY");
        assert_eq!(secrets::OPENROUTER_KEY, "openrouter_api_key");
    }
}

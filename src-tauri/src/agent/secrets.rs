//! Where a provider secret lives, and how it stays **syncable**.
//!
//! One interface, two backends, chosen when the store is opened:
//!
//! * [`VaultBackend`] — the OS credential store (macOS Keychain Services, Windows
//!   Credential Manager, a Secret Service on Linux). **Desktop only**: `keyring`
//!   is absent from the mobile dependency sections, so a mobile build cannot fail
//!   on a credential store Tine has not verified on a real device yet.
//! * [`FileBackend`] — an owner-only file in the app-data dir, written through the
//!   same audited `atomic_write_private` door quick share's records use (0600 on
//!   Unix-family targets from creation). Used wherever no vault exists: every
//!   mobile target today, and a desktop whose session has no Secret Service.
//!
//! The UI is told which backend holds the key and is **never shown the value**:
//! `agent_secret_status` returns a mask ([`mask`]) and nothing else.
//!
//! ## Sync (the reason secrets have *names*)
//!
//! A secret is addressed by a stable name ([`OPENROUTER_KEY`]) because the future
//! sync server keys sealed envelopes by name — `AgentStore::put_secret(name,
//! sealed_blob)` in `05-sync-and-storage.md`. Three consequences hold here, so the
//! sync work stays additive rather than a redesign:
//!
//! * **The local backend is irrelevant to sync.** An envelope is produced from the
//!   secret's *value*, and this module is the only place a value is ever read.
//! * **Per-secret opt-in, client-side sealing.** The server stores ciphertext; the
//!   local file is never uploaded as-is, and nothing here writes a secret into the
//!   event log, the graph, a log line, an export or a synced transcript.
//! * **Names are contract, not implementation.** Renaming one orphans a shipped
//!   envelope on every device the user synced it to, so the name lives in
//!   `docs/contracts/agent-tools.md`.
//!
//! Sealing itself lands with the sync server (a user-held key is needed, and this
//! is the wrong place to invent the scheme); what this module guarantees is that a
//! secret can be read, re-written and enumerated by name in Rust, which is all the
//! sealing path needs.

use std::collections::BTreeMap;
use std::path::PathBuf;
// `Path` is the return type of the test-only accessor below; the shipped build has no
// reader for it yet, and an ungated import would warn.
#[cfg(test)]
use std::path::Path;
use std::sync::Mutex;

/// The OpenRouter key's name. Stable: see the module docs on sync.
pub(crate) const OPENROUTER_KEY: &str = "openrouter_api_key";

/// The `agent-secrets-json` format version. A future sealed variant is version 2,
/// so both can coexist while a device migrates.
const FORMAT_VERSION: u32 = 1;

/// The file backend's file name inside the agent's app-data directory.
const SECRETS_FILE: &str = "secrets.json";

/// What the user is told when the file is there but unreadable. Nothing is written
/// over it: the discipline quick share's records already follow, because rebuilding
/// from an empty document would destroy the key of a working install.
pub(crate) const SECRETS_UNREADABLE: &str =
    "Tine cannot read its stored agent secrets (agent/secrets.json); nothing was changed";

/// Which backend holds a secret. Reported to the UI so a user can tell a keychain
/// from a file; never inferred by the caller.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Backend {
    /// The OS credential store.
    OsVault,
    /// An owner-only app-data file, used where the OS has no vault Tine can reach.
    AppDataFile,
}

/// The one interface. Every backend answers the same three questions, so the
/// selection above is invisible to the agent.
pub(crate) trait SecretBackend: Send + Sync {
    fn backend(&self) -> Backend;
    fn get(&self, name: &str) -> Result<Option<String>, String>;
    fn set(&self, name: &str, secret: &str) -> Result<(), String>;
    fn delete(&self, name: &str) -> Result<(), String>;
}

/// A hint that identifies a key without being one: four leading and four trailing
/// characters.
///
/// Enough for a user to tell "the key I pasted" from the other one, and useless to
/// anyone reading over a shoulder. A secret too short to mask usefully shows
/// nothing rather than most of itself.
pub(crate) fn mask(secret: &str) -> String {
    let trimmed = secret.trim();
    let count = trimmed.chars().count();
    if count <= 8 {
        return "…".to_string();
    }
    let head: String = trimmed.chars().take(4).collect();
    let tail: String = trimmed.chars().skip(count - 4).collect();
    format!("{head}…{tail}")
}

/// The OS credential store.
///
/// Desktop only: the `keyring` dependency appears in a per-OS target section in
/// `src-tauri/Cargo.toml`, each enabling that platform's store, and in none of the
/// mobile sections.
#[cfg(any(target_os = "macos", target_os = "linux", target_os = "windows"))]
const VAULT_SERVICE: &str = "tine";

#[cfg(any(target_os = "macos", target_os = "linux", target_os = "windows"))]
pub(crate) struct VaultBackend {
    service: String,
}

#[cfg(any(target_os = "macos", target_os = "linux", target_os = "windows"))]
impl VaultBackend {
    pub(crate) fn new(service: &str) -> Self {
        Self {
            service: service.to_string(),
        }
    }

    /// Whether this session can reach a credential store at all.
    ///
    /// `store_status` initializes the platform store once and reports the result.
    /// That is the honest probe for the case that matters: a Linux session with no
    /// Secret Service on the bus serves `Err`, and the caller falls back to the file
    /// backend instead of failing the feature.
    pub(crate) fn available() -> bool {
        keyring::Entry::store_status().is_ok()
    }

    fn entry(&self, name: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(&self.service, name).map_err(|error| error.to_string())
    }
}

#[cfg(any(target_os = "macos", target_os = "linux", target_os = "windows"))]
impl SecretBackend for VaultBackend {
    fn backend(&self) -> Backend {
        Backend::OsVault
    }

    fn get(&self, name: &str) -> Result<Option<String>, String> {
        match self.entry(name)?.get_password() {
            Ok(secret) => Ok(Some(secret)),
            // Never set, or deleted: an absence, not a failure.
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }

    fn set(&self, name: &str, secret: &str) -> Result<(), String> {
        self.entry(name)?
            .set_password(secret)
            .map_err(|error| error.to_string())
    }

    fn delete(&self, name: &str) -> Result<(), String> {
        match self.entry(name)?.delete_credential() {
            // Deleting what is not there is exactly what the caller asked for.
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    }
}

/// An owner-only file in the app-data dir.
///
/// Used wherever no OS vault exists, which is why the secrets file is a declared
/// format (`agent-secrets-json`, `scripts/lib/og-enforcement.mjs`) rather than an
/// implementation detail: it is durable state a backup or a support request can see.
pub(crate) struct FileBackend {
    path: PathBuf,
    /// Serializes read-modify-write. The file is the shared state, and the UI sets
    /// and clears secrets in quick succession, so two writers dropping each other's
    /// change is a real sequence rather than a theoretical one.
    lock: Mutex<()>,
}

/// The `agent-secrets-json` document. `v` matches quick share's records convention.
#[derive(serde::Deserialize, serde::Serialize)]
struct SecretsFile {
    v: u32,
    secrets: BTreeMap<String, String>,
}

impl FileBackend {
    pub(crate) fn new(dir: impl Into<PathBuf>) -> Self {
        Self {
            path: dir.into().join(SECRETS_FILE),
            lock: Mutex::new(()),
        }
    }

    /// Where the file is — for a support request, never its contents.
    ///
    /// `cfg(test)` because nothing in the shipped build reads it yet. A diagnostic that
    /// names the file (never its contents) is where this earns its keep, and until then
    /// the attribute is what keeps `cargo build` warning-free.
    #[cfg(test)]
    pub(crate) fn path(&self) -> &Path {
        &self.path
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, ()> {
        self.lock
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Read the document.
    ///
    /// A missing file is `no secrets`; **any other failure aborts**, because taking a
    /// transient error for "empty" would erase every other secret on the next write.
    /// That is the same rule `device_io::atomic_update` documents, and here it
    /// protects a key the user may have pasted once and not remember.
    fn read(&self) -> Result<BTreeMap<String, String>, String> {
        match crate::device_io::read_app_text(&self.path) {
            Ok(text) => serde_json::from_str::<SecretsFile>(&text)
                .ok()
                .filter(|file| file.v == FORMAT_VERSION)
                .map(|file| file.secrets)
                .ok_or_else(|| SECRETS_UNREADABLE.to_string()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
            Err(_) => Err(SECRETS_UNREADABLE.to_string()),
        }
    }

    /// Write the document through the audited owner-only door: the temp is 0600 from
    /// creation, so neither it nor the renamed file is ever readable by others.
    fn write(&self, secrets: &BTreeMap<String, String>) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let bytes = serde_json::to_vec(&SecretsFile {
            v: FORMAT_VERSION,
            secrets: secrets.clone(),
        })
        .map_err(|error| error.to_string())?;
        crate::device_io::atomic_write_private(&self.path, &bytes)
            .map_err(|error| error.to_string())
    }
}

impl SecretBackend for FileBackend {
    fn backend(&self) -> Backend {
        Backend::AppDataFile
    }

    fn get(&self, name: &str) -> Result<Option<String>, String> {
        let _guard = self.lock();
        Ok(self.read()?.get(name).cloned())
    }

    fn set(&self, name: &str, secret: &str) -> Result<(), String> {
        let _guard = self.lock();
        let mut secrets = self.read()?;
        secrets.insert(name.to_string(), secret.to_string());
        self.write(&secrets)
    }

    fn delete(&self, name: &str) -> Result<(), String> {
        let _guard = self.lock();
        let mut secrets = self.read()?;
        // Deleting an absent secret changes nothing, so the file is not rewritten:
        // a user clearing an unset key must not touch disk at all.
        if secrets.remove(name).is_none() {
            return Ok(());
        }
        self.write(&secrets)
    }
}

/// The app's secret store: the OS vault where the platform has one, else the
/// owner-only file.
pub(crate) struct SecretStore {
    backend: Box<dyn SecretBackend>,
}

impl SecretStore {
    /// Open the store for this app.
    ///
    /// The app-data directory comes from `app.path()`, never a host path, so a
    /// portable instance keeps its agent state beside its executable
    /// (`src-tauri/src/portable.rs` guards every call site for this).
    pub(crate) fn open(app: &tauri::AppHandle) -> Result<Self, String> {
        Ok(Self {
            backend: backend_for(app)?,
        })
    }

    /// A store over a caller-supplied backend, so the store's own rules can be
    /// tested without a keychain or a real app handle.
    #[cfg(test)]
    pub(crate) fn over(backend: impl SecretBackend + 'static) -> Self {
        Self {
            backend: Box::new(backend),
        }
    }

    /// Which backend holds the secrets. Reported to the UI; never assumed.
    pub(crate) fn backend(&self) -> Backend {
        self.backend.backend()
    }

    pub(crate) fn get(&self, name: &str) -> Result<Option<String>, String> {
        self.backend.get(name)
    }

    pub(crate) fn set(&self, name: &str, secret: &str) -> Result<(), String> {
        self.backend.set(name, secret)
    }

    pub(crate) fn delete(&self, name: &str) -> Result<(), String> {
        self.backend.delete(name)
    }
}

/// The agent's own app-data directory, `<app data>/agent`.
pub(crate) fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    Ok(dir.join("agent"))
}

/// Backend selection: the vault when this platform and session have a usable one,
/// else the owner-only file.
fn backend_for(app: &tauri::AppHandle) -> Result<Box<dyn SecretBackend>, String> {
    #[cfg(any(target_os = "macos", target_os = "linux", target_os = "windows"))]
    if VaultBackend::available() {
        return Ok(Box::new(VaultBackend::new(VAULT_SERVICE)));
    }
    Ok(Box::new(FileBackend::new(data_dir(app)?)))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A scratch directory for one test, removed when it drops.
    struct Scratch(PathBuf);

    impl Scratch {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir()
                .join(format!("tine-agent-secrets-{}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn backend(&self) -> FileBackend {
            FileBackend::new(self.0.clone())
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// An in-memory backend: the store's rules without a keychain or a file. Tests
    /// must never touch the developer's real keychain — a macOS read can prompt.
    #[derive(Default)]
    struct MemoryBackend {
        secrets: Mutex<BTreeMap<String, String>>,
    }

    impl SecretBackend for MemoryBackend {
        fn backend(&self) -> Backend {
            Backend::OsVault
        }

        fn get(&self, name: &str) -> Result<Option<String>, String> {
            Ok(self.secrets.lock().unwrap().get(name).cloned())
        }

        fn set(&self, name: &str, secret: &str) -> Result<(), String> {
            self.secrets
                .lock()
                .unwrap()
                .insert(name.to_string(), secret.to_string());
            Ok(())
        }

        fn delete(&self, name: &str) -> Result<(), String> {
            self.secrets.lock().unwrap().remove(name);
            Ok(())
        }
    }

    #[test]
    fn a_mask_names_a_key_without_being_one() {
        assert_eq!(mask("sk-or-v1-0123456789abcdef"), "sk-o…cdef");
        // Too short to mask usefully shows nothing at all, rather than most of itself.
        assert_eq!(mask("sk-short"), "…");
        assert_eq!(mask(""), "…");
        // A pasted value is trimmed, so a trailing newline is not part of the key.
        assert_eq!(mask("  sk-or-v1-0123456789abcdef\n"), "sk-o…cdef");
        // Counted in characters, so a non-ASCII key cannot split a byte sequence.
        assert_eq!(mask("абвгд-ежзий"), "абвг…жзий");
    }

    #[test]
    fn the_file_backend_round_trips_under_a_stable_name() {
        let scratch = Scratch::new("round-trip");
        let backend = scratch.backend();
        assert_eq!(backend.get(OPENROUTER_KEY).unwrap(), None);
        backend.set(OPENROUTER_KEY, "sk-or-v1-first").unwrap();
        assert_eq!(
            backend.get(OPENROUTER_KEY).unwrap().as_deref(),
            Some("sk-or-v1-first")
        );
        backend.set(OPENROUTER_KEY, "sk-or-v1-second").unwrap();
        assert_eq!(
            backend.get(OPENROUTER_KEY).unwrap().as_deref(),
            Some("sk-or-v1-second")
        );
        backend.delete(OPENROUTER_KEY).unwrap();
        assert_eq!(backend.get(OPENROUTER_KEY).unwrap(), None);
    }

    #[test]
    fn storing_one_secret_never_drops_another() {
        // The read-modify-write the lock protects, and the reason a transient read
        // failure must abort instead of looking like an empty file.
        let scratch = Scratch::new("two-secrets");
        let backend = scratch.backend();
        backend.set(OPENROUTER_KEY, "first").unwrap();
        backend.set("tavily_api_key", "second").unwrap();
        assert_eq!(
            backend.get(OPENROUTER_KEY).unwrap().as_deref(),
            Some("first")
        );
        backend.delete("tavily_api_key").unwrap();
        assert_eq!(
            backend.get(OPENROUTER_KEY).unwrap().as_deref(),
            Some("first")
        );
    }

    #[test]
    fn the_file_is_the_declared_versioned_format() {
        let scratch = Scratch::new("format");
        let backend = scratch.backend();
        backend.set(OPENROUTER_KEY, "sk-or-v1-abc").unwrap();
        let doc: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(backend.path()).unwrap()).unwrap();
        assert_eq!(doc["v"], serde_json::json!(FORMAT_VERSION));
        assert_eq!(
            doc["secrets"][OPENROUTER_KEY],
            serde_json::json!("sk-or-v1-abc")
        );
    }

    #[test]
    fn an_unreadable_file_is_refused_rather_than_rebuilt() {
        let scratch = Scratch::new("unreadable");
        let backend = scratch.backend();
        backend.set(OPENROUTER_KEY, "sk-or-v1-abc").unwrap();
        std::fs::write(backend.path(), b"{ this is not the format }").unwrap();

        // Writing would erase whatever is in there, so it is refused...
        assert_eq!(
            backend.set("tavily_api_key", "x").unwrap_err(),
            SECRETS_UNREADABLE
        );
        // ...and the file is left exactly as the user's disk had it.
        assert_eq!(
            std::fs::read_to_string(backend.path()).unwrap(),
            "{ this is not the format }"
        );
    }

    #[test]
    fn a_future_format_version_is_refused_too() {
        let scratch = Scratch::new("future-version");
        let backend = scratch.backend();
        std::fs::write(
            backend.path(),
            br#"{"v":99,"secrets":{"openrouter_api_key":"x"}}"#,
        )
        .unwrap();
        assert_eq!(backend.get(OPENROUTER_KEY).unwrap_err(), SECRETS_UNREADABLE);
    }

    #[test]
    fn deleting_an_absent_secret_does_not_rewrite_the_file() {
        let scratch = Scratch::new("absent-delete");
        let backend = scratch.backend();
        backend.set(OPENROUTER_KEY, "sk-or-v1-abc").unwrap();
        let before = std::fs::read(backend.path()).unwrap();
        backend.delete("tavily_api_key").unwrap();
        assert_eq!(std::fs::read(backend.path()).unwrap(), before);
    }

    #[test]
    fn deleting_from_a_missing_file_is_not_an_error() {
        let scratch = Scratch::new("missing-delete");
        let backend = scratch.backend();
        backend.delete(OPENROUTER_KEY).unwrap();
        assert!(
            !backend.path().exists(),
            "nothing to delete means no file is created"
        );
    }

    #[test]
    fn the_store_reports_its_backend_and_answers_through_it() {
        let store = SecretStore::over(MemoryBackend::default());
        assert_eq!(store.backend(), Backend::OsVault);
        assert_eq!(store.get(OPENROUTER_KEY).unwrap(), None);
        store.set(OPENROUTER_KEY, "sk-or-v1-abc").unwrap();
        assert_eq!(
            store.get(OPENROUTER_KEY).unwrap().as_deref(),
            Some("sk-or-v1-abc")
        );
        store.delete(OPENROUTER_KEY).unwrap();
        assert_eq!(store.get(OPENROUTER_KEY).unwrap(), None);
    }

    #[test]
    fn the_secret_name_and_file_name_are_contract() {
        // A synced envelope is keyed by the name, so renaming it orphans a shipped
        // secret on every device the user had shared it with.
        assert_eq!(OPENROUTER_KEY, "openrouter_api_key");
        assert_eq!(SECRETS_FILE, "secrets.json");
        assert_eq!(FORMAT_VERSION, 1);
    }

    /// A real round trip through the operating system's credential store.
    ///
    /// `#[ignore]`d because it writes to whoever runs it: a macOS keychain entry
    /// created by a differently-signed binary can prompt on a later read. So it is
    /// run deliberately, and it is the only place the vault backend is exercised:
    ///
    /// ```text
    /// cargo test --lib -- --ignored agent::secrets::tests::the_os_vault_round_trips
    /// ```
    ///
    /// It uses a probe service and a name no real install uses, and deletes what it
    /// wrote.
    #[cfg(any(target_os = "macos", target_os = "linux", target_os = "windows"))]
    #[test]
    #[ignore]
    fn the_os_vault_round_trips() {
        if !VaultBackend::available() {
            eprintln!("this session has no credential store, so there is nothing to verify");
            return;
        }
        let backend = VaultBackend::new("tine-agent-probe");
        let name = "round-trip-probe";
        backend.delete(name).unwrap();
        assert_eq!(backend.get(name).unwrap(), None, "a probe starts absent");
        backend.set(name, "sk-or-v1-probe").unwrap();
        assert_eq!(
            backend.get(name).unwrap().as_deref(),
            Some("sk-or-v1-probe"),
            "what the vault stored is what it returns"
        );
        backend.delete(name).unwrap();
        assert_eq!(
            backend.get(name).unwrap(),
            None,
            "and deleting leaves nothing"
        );
    }
}

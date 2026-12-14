//! The agent's conversation history: one file in app data, and the seam the future
//! sync adapter will use.
//!
//! **Why a file, not a database.** The record is small (a capped list of
//! conversations), the app already owns an audited owner-only writer for app data
//! (`device_io::atomic_write_private`, the same one `agent/secrets.json` uses), and a
//! file is one unit to seal and hand over — which is what syncing wants. Nothing here
//! needs a query a `Vec` cannot answer.
//!
//! **What Rust owns, and what it does not.** The envelope is Rust's: the format
//! version, the list, the caps, the permissions, the atomic write. A *conversation* is
//! the webview's JSON, kept as it is: Rust is not the record's owner (the panel is its
//! only writer and reader), and a second schema here would have to be kept in step with
//! `src/agent/conversations.ts` forever. So this validates what it must (version, an
//! array, the caps) and does not invent the rest.
//!
//! **Sync (recorded, not implemented).** The file is the unit a syncing device
//! exchanges, and the shape is already merge-friendly: `v` is the format version, a
//! conversation is addressed by its `id`, and `updatedAt` is what a last-writer-wins
//! merge needs. Nothing graph-specific is inside — no page paths, no revs — so a record
//! can travel between devices whose graphs live in different folders. The remaining
//! design (an envelope keyed by conversation id, a conflict policy, and what a *stale*
//! meeting of two devices does) belongs to the sync-server work; see
//! `.plans/agent/05-sync-and-storage.md` and `docs/contracts/agent-tools.md` §History.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The file's name, inside the agent's app-data directory (`secrets::data_dir`, the
/// same directory `agent/secrets.json` lives in).
const HISTORY_FILE: &str = "history.json";

/// The document version. A file with another version is **refused, not migrated**: an
/// unknown version may hold conversations a later Tine would misread, and guessing is
/// how a history gets mangled.
pub(crate) const FORMAT_VERSION: u64 = 1;

/// Caps, so one runaway session cannot make the file unbounded. A history that cannot
/// be read at startup is worse than a bounded one, and these are the bounds.
pub(crate) const MAX_CONVERSATIONS: usize = 50;
pub(crate) const MAX_BLOCKS: usize = 400;
pub(crate) const MAX_BYTES: usize = 8 * 1024 * 1024;

/// The document, exactly as it is written.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub(crate) struct HistoryDocument {
    pub(crate) v: u64,
    /// The conversations, newest first (the order the panel shows).
    pub(crate) conversations: Vec<Value>,
}

/// What a save did, so the panel can report it without re-reading the file.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HistorySaved {
    pub(crate) conversations: usize,
    pub(crate) bytes: usize,
    /// Conversations the cap dropped, and blocks it dropped inside them.
    #[serde(skip_serializing_if = "is_zero")]
    pub(crate) dropped_conversations: usize,
    #[serde(skip_serializing_if = "is_zero")]
    pub(crate) dropped_blocks: usize,
}

fn is_zero(value: &usize) -> bool {
    *value == 0
}

/// Cut a document to the caps, answering what was dropped.
///
/// The *newest* conversations and the *latest* blocks of each are what survive: a
/// history is for continuing what was just being discussed, and the tail is what the
/// transcript's end means.
pub(crate) fn trim(document: &mut HistoryDocument) -> (usize, usize) {
    let dropped_conversations = document
        .conversations
        .len()
        .saturating_sub(MAX_CONVERSATIONS);
    document.conversations.truncate(MAX_CONVERSATIONS);
    let mut dropped_blocks = 0;
    for conversation in &mut document.conversations {
        let Some(blocks) = conversation
            .get_mut("blocks")
            .and_then(|blocks| blocks.as_array_mut())
        else {
            continue;
        };
        if blocks.len() > MAX_BLOCKS {
            dropped_blocks += blocks.len() - MAX_BLOCKS;
            blocks.drain(..blocks.len() - MAX_BLOCKS);
        }
    }
    (dropped_conversations, dropped_blocks)
}

/// A file's text → the document, or why it cannot be read.
pub(crate) fn parse(text: &str) -> Result<HistoryDocument, String> {
    let document: HistoryDocument = serde_json::from_str(text)
        .map_err(|error| format!("The agent history file is not readable: {error}"))?;
    if document.v != FORMAT_VERSION {
        return Err(format!(
            "The agent history file is version {} and this Tine writes version {FORMAT_VERSION}",
            document.v
        ));
    }
    Ok(document)
}

/// The document → the bytes to write, or why they may not be written.
pub(crate) fn encode(document: &HistoryDocument) -> Result<Vec<u8>, String> {
    let bytes = serde_json::to_vec(document)
        .map_err(|error| format!("The agent history could not be encoded: {error}"))?;
    if bytes.len() > MAX_BYTES {
        return Err(format!(
            "The agent history would be {} bytes, over the {MAX_BYTES}-byte bound",
            bytes.len()
        ));
    }
    Ok(bytes)
}

/// Where the history lives.
pub(crate) fn path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(super::secrets::data_dir(app)?.join(HISTORY_FILE))
}

/// Read the document.
///
/// A **missing** file is an empty history (the first run); **any other** failure is an
/// error, never an empty list, because answering "no conversations" to an unreadable
/// file would let the next save overwrite a history the user still has. That is the
/// same rule `agent/secrets.rs` keeps, for the same reason.
pub(crate) fn load(path: &std::path::Path) -> Result<HistoryDocument, String> {
    match crate::device_io::read_app_text(path) {
        Ok(text) => parse(&text),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(HistoryDocument {
            v: FORMAT_VERSION,
            conversations: Vec::new(),
        }),
        Err(error) => Err(format!("The agent history file could not be read: {error}")),
    }
}

/// Write the document through the audited owner-only door (a 0600 temp, fsynced, then
/// renamed), answering what the caps dropped.
pub(crate) fn save(
    path: &std::path::Path,
    document: &HistoryDocument,
) -> Result<HistorySaved, String> {
    if document.v != FORMAT_VERSION {
        return Err(format!(
            "Refusing to write a version {} agent history (this Tine writes {FORMAT_VERSION})",
            document.v
        ));
    }
    let mut trimmed = document.clone();
    let (dropped_conversations, dropped_blocks) = trim(&mut trimmed);
    let bytes = encode(&trimmed)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    crate::device_io::atomic_write_private(path, &bytes).map_err(|error| error.to_string())?;
    Ok(HistorySaved {
        conversations: trimmed.conversations.len(),
        bytes: bytes.len(),
        dropped_conversations,
        dropped_blocks,
    })
}

/// The conversation history, for the panel to hydrate from at startup (ADR 0081).
///
/// Device-local app data, not the graph: history survives a graph change, and the file
/// carries nothing graph-specific. No key, no graph, no network.
#[tauri::command]
pub(crate) async fn agent_history_load(app: tauri::AppHandle) -> Result<HistoryDocument, String> {
    let handle = app.clone();
    crate::state::off_ui(move || load(&path(&handle)?)).await
}

/// Store the conversation history (ADR 0081, Slice 3).
///
/// Called with the whole document, because the panel owns the list and the caps are
/// applied here: one file, one writer, no partial updates to get out of step.
#[tauri::command]
pub(crate) async fn agent_history_save(
    app: tauri::AppHandle,
    document: HistoryDocument,
) -> Result<HistorySaved, String> {
    let handle = app.clone();
    crate::state::off_ui(move || save(&path(&handle)?, &document)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn conversation(id: &str, blocks: usize) -> Value {
        json!({
            "id": id,
            "title": "a chat",
            "updatedAt": 1,
            "blocks": (0..blocks)
                .map(|n| json!({ "kind": "user", "text": format!("b{n}") }))
                .collect::<Vec<_>>(),
        })
    }

    #[test]
    fn a_missing_file_is_an_empty_history_and_a_readable_one_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history.json");
        let empty = load(&path).unwrap();
        assert_eq!(empty.v, FORMAT_VERSION);
        assert!(empty.conversations.is_empty());

        let document = HistoryDocument {
            v: FORMAT_VERSION,
            conversations: vec![conversation("c1", 3)],
        };
        save(&path, &document).unwrap();
        assert_eq!(load(&path).unwrap(), document);
    }

    #[test]
    fn another_version_is_refused_rather_than_migrated_or_ignored() {
        let newer = json!({ "v": 2, "conversations": [] }).to_string();
        assert!(parse(&newer).is_err());
        assert!(parse("not json at all").is_err());
        // And a save that would write a foreign version is refused too.
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history.json");
        let foreign = HistoryDocument {
            v: 2,
            conversations: Vec::new(),
        };
        assert!(save(&path, &foreign).is_err());
        assert!(!path.exists(), "a refused save must write nothing");
    }

    #[test]
    fn the_caps_drop_the_oldest_conversations_and_the_stalest_blocks() {
        let mut document = HistoryDocument {
            v: FORMAT_VERSION,
            conversations: (0..MAX_CONVERSATIONS + 3)
                .map(|n| conversation(&format!("c{n}"), 2))
                .collect(),
        };
        // Newest first is the panel's order, so the first are the ones kept.
        let (dropped_conversations, dropped_blocks) = trim(&mut document);
        assert_eq!(dropped_conversations, 3);
        assert_eq!(dropped_blocks, 0);
        assert_eq!(document.conversations.len(), MAX_CONVERSATIONS);
        assert_eq!(document.conversations[0]["id"], json!("c0"));

        let mut long = HistoryDocument {
            v: FORMAT_VERSION,
            conversations: vec![conversation("c1", MAX_BLOCKS + 2)],
        };
        let (dropped_conversations, dropped_blocks) = trim(&mut long);
        assert_eq!(dropped_conversations, 0);
        assert_eq!(dropped_blocks, 2);
        let blocks = long.conversations[0]["blocks"].as_array().unwrap();
        assert_eq!(blocks.len(), MAX_BLOCKS);
        // The *tail* survives: the end of the transcript is what a continuation needs.
        assert_eq!(blocks[0]["text"], json!("b2"));
    }

    #[test]
    fn a_conversation_without_blocks_is_kept_as_it_is() {
        // The webview owns the shape; a row Rust does not recognise is not a reason to
        // drop a conversation the user can still see.
        let mut document = HistoryDocument {
            v: FORMAT_VERSION,
            conversations: vec![json!({ "id": "c1" }), json!({ "blocks": "not an array" })],
        };
        trim(&mut document);
        assert_eq!(document.conversations.len(), 2);
    }

    #[test]
    fn an_oversized_document_is_refused_by_the_byte_bound() {
        let document = HistoryDocument {
            v: FORMAT_VERSION,
            conversations: vec![json!({ "id": "c1", "text": "x".repeat(MAX_BYTES) })],
        };
        let error = encode(&document).unwrap_err();
        assert!(error.contains("over the"), "{error}");

        // And a save refuses instead of writing a partial file.
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history.json");
        assert!(save(&path, &document).is_err());
        assert!(!path.exists());
    }

    #[test]
    fn the_wire_names_are_the_ones_the_panel_reads() {
        let saved = HistorySaved {
            conversations: 3,
            bytes: 1200,
            dropped_conversations: 0,
            dropped_blocks: 2,
        };
        let wire = serde_json::to_value(&saved).unwrap();
        assert_eq!(wire["conversations"], json!(3));
        assert_eq!(wire["bytes"], json!(1200));
        assert!(
            wire.get("droppedConversations").is_none(),
            "absent, not zero"
        );
        assert_eq!(wire["droppedBlocks"], json!(2));

        let document = HistoryDocument {
            v: FORMAT_VERSION,
            conversations: vec![conversation("c1", 1)],
        };
        let wire = serde_json::to_value(&document).unwrap();
        assert_eq!(wire["v"], json!(1));
        assert_eq!(wire["conversations"][0]["id"], json!("c1"));
    }
}

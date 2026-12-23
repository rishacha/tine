//! The engine-time companion (ADR 0090): the per-block creation and
//! last-modified instants a page's markdown deliberately does not carry.
//!
//! Engine time is a fact, not a property. It is owned by the store, read-only to
//! the user (like `id`), and persisted in a **per-page companion file inside the
//! graph** so it survives a cold launch and a `git clone` — never in the
//! markdown, never only in the disposable launch checkpoint (ADR 0070).
//!
//! This module is the format commitment alone: it parses and renders the EDN
//! document (the graph's existing metadata format, `tine_core::edn`) and does no
//! I/O. The store's write path and cold-launch read are wired on top of it.
//!
//! Shape (one map, keyed by the block's authored id):
//!
//! ```edn
//! {:tine-engine-time 1
//!  :blocks {#uuid "6650b2a1-…" {:created-at 1734300000000
//!                              :modified-at 1734305000000}}}
//! ```
//!
//! Rendering is **byte-stable** (the map is ordered by id), so a companion whose
//! instants did not change produces identical bytes and the graph's autocommit
//! records no diff. Parsing is lenient: a companion that is missing, malformed or
//! of another version yields the blocks it can read and nothing else — absence is
//! a fact about a block (the UI shows "—"), not an error, matching the launch
//! checkpoint's own "never refused, repaired or migrated" rule.

// Nothing reads or writes a companion yet: this is ADR 0090 step 1, the format
// commitment alone. Its items are exercised only by the tests below until the
// later steps (the projection fields, the cold-launch read, the guarded write)
// consume them, so the dead-code lint stays quiet in the meantime.
#![allow(dead_code)]

use std::collections::BTreeMap;

use tine_core::edn::{self, Edn};

/// One block's engine-owned instants, in epoch milliseconds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BlockInstant {
    /// When the block was first created. Set once, never changed.
    pub created_at_ms: i64,
    /// When the block's bytes last changed.
    pub modified_at_ms: i64,
}

/// A page's companion: the authored block id → its instants.
pub type Companion = BTreeMap<String, BlockInstant>;

/// The document's version marker. Bump when the shape changes meaning, so an
/// unrecognised companion is read as empty rather than misread.
pub const COMPANION_VERSION: i64 = 1;

const VERSION_KEY: &str = "tine-engine-time";
const BLOCKS_KEY: &str = "blocks";
const CREATED_KEY: &str = "created-at";
const MODIFIED_KEY: &str = "modified-at";

/// Render a companion as its EDN document (compact, stable, one line).
///
/// Byte-stable: the map is a `BTreeMap`, so the output is identical for equal
/// contents and a no-op save produces no diff.
pub fn render(companion: &Companion) -> String {
    let blocks = companion
        .iter()
        .map(|(id, instant)| {
            (
                Edn::Tagged("uuid".to_string(), Box::new(Edn::Str(id.clone()))),
                Edn::Map(vec![
                    (
                        Edn::Keyword(CREATED_KEY.to_string()),
                        Edn::Int(instant.created_at_ms),
                    ),
                    (
                        Edn::Keyword(MODIFIED_KEY.to_string()),
                        Edn::Int(instant.modified_at_ms),
                    ),
                ]),
            )
        })
        .collect::<Vec<_>>();
    let document = Edn::Map(vec![
        (
            Edn::Keyword(VERSION_KEY.to_string()),
            Edn::Int(COMPANION_VERSION),
        ),
        (Edn::Keyword(BLOCKS_KEY.to_string()), Edn::Map(blocks)),
    ]);
    edn::to_string(&document)
}

/// Read a companion's EDN document. Lenient: anything unreadable, of another
/// version, or missing an instant contributes no block — never a partial or
/// invented one.
pub fn parse(text: &str) -> Companion {
    let Some(Edn::Map(top)) = edn::parse(text) else {
        return Companion::new();
    };
    let version_ok = top
        .iter()
        .find(|pair| is_keyword(&pair.0, VERSION_KEY))
        .and_then(|pair| pair.1.as_i64())
        .is_some_and(|version| version == COMPANION_VERSION);
    if !version_ok {
        return Companion::new();
    }
    let Some(blocks_pair) = top.iter().find(|pair| is_keyword(&pair.0, BLOCKS_KEY)) else {
        return Companion::new();
    };
    let Edn::Map(blocks) = &blocks_pair.1 else {
        return Companion::new();
    };
    let mut companion = Companion::new();
    for (id, instants) in blocks {
        let Some(id) = id.as_str() else {
            continue;
        };
        let Edn::Map(instants) = instants else {
            continue;
        };
        let created = keyword_i64(instants, CREATED_KEY);
        let modified = keyword_i64(instants, MODIFIED_KEY);
        if let (Some(created_at_ms), Some(modified_at_ms)) = (created, modified) {
            companion.insert(
                id.to_string(),
                BlockInstant {
                    created_at_ms,
                    modified_at_ms,
                },
            );
        }
    }
    companion
}

/// The `i64` a keyword names in a map, or `None`.
fn keyword_i64(pairs: &[(Edn, Edn)], key: &str) -> Option<i64> {
    pairs
        .iter()
        .find(|pair| is_keyword(&pair.0, key))
        .and_then(|pair| pair.1.as_i64())
}

fn is_keyword(edn: &Edn, name: &str) -> bool {
    matches!(edn, Edn::Keyword(k) if k == name)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID1: &str = "6650b2a1-0000-0000-0000-000000000001";
    const ID2: &str = "6650b2a1-0000-0000-0000-000000000002";

    fn sample() -> Companion {
        Companion::from([
            (
                ID2.to_string(),
                BlockInstant {
                    created_at_ms: 1_700_000_100_000,
                    modified_at_ms: 1_700_000_500_000,
                },
            ),
            (
                ID1.to_string(),
                BlockInstant {
                    created_at_ms: 1_700_000_000_000,
                    modified_at_ms: 1_700_000_000_000,
                },
            ),
        ])
    }

    #[test]
    fn round_trips_every_block_and_instant() {
        let companion = sample();
        assert_eq!(parse(&render(&companion)), companion);
    }

    #[test]
    fn rendering_is_byte_stable_and_ordered_by_id() {
        // The ids are inserted out of order; the output must order them, so an
        // unchanged companion always renders identical bytes (no git churn).
        let text = render(&sample());
        let first = text.find(ID1).expect("ID1 present");
        let second = text.find(ID2).expect("ID2 present");
        assert!(first < second, "ids must render ascending: {text}");
        assert_eq!(text, render(&sample()), "render must be deterministic");
    }

    #[test]
    fn an_empty_companion_reads_back_empty() {
        assert_eq!(parse(""), Companion::new());
        assert_eq!(parse("not edn at all ((( "), Companion::new());
        assert_eq!(parse("{:blocks {}}"), Companion::new(), "no version marker");
    }

    #[test]
    fn another_version_is_read_as_empty_not_misread() {
        let text = "{:tine-engine-time 99 :blocks {#uuid \"a\" {:created-at 1 :modified-at 2}}}";
        assert_eq!(parse(text), Companion::new());
    }

    #[test]
    fn a_block_missing_an_instant_contributes_nothing() {
        let text = "{:tine-engine-time 1 :blocks \
                    {#uuid \"a\" {:created-at 1 :modified-at 2} \
                     #uuid \"b\" {:created-at 3} \
                     #uuid \"c\" {:created-at \"not-a-number\" :modified-at 4}}}";
        let parsed = parse(text);
        assert_eq!(
            parsed.get("a"),
            Some(&BlockInstant {
                created_at_ms: 1,
                modified_at_ms: 2
            })
        );
        assert_eq!(parsed.get("b"), None, "missing modified-at");
        assert_eq!(parsed.get("c"), None, "non-integer instant");
    }

    #[test]
    fn unknown_keys_and_a_non_map_block_are_ignored() {
        let text = "{:tine-engine-time 1 :note \"mine\" :blocks \
                    {#uuid \"a\" {:created-at 1 :modified-at 2 :extra 9} \
                     #uuid \"b\" \"just a string\"}}";
        let parsed = parse(text);
        assert_eq!(parsed.len(), 1);
        assert!(parsed.contains_key("a"));
    }
}

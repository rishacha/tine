//! ADR 0089: a property whose whole value is an ISO date/time NAMES that day's
//! journal page, so a record is a Linked Reference of its day while the block
//! keeps its home. ADR 0088 keeps the other half — the move of a journal-homed
//! record whose timestamp names another day — and the two never apply to one
//! block: a block that lives on a page is never a reference of that page
//! (`refs::ReferenceSourceExclusions`), so a day's own record stays content.
//!
//! Only the VALUE SHAPE decides (`yyyy-MM-dd`, optional ` HH:MM`/`THH:MM`,
//! optional `:SS`), the same grammar `src/sheet/typed.ts` recognizes: an
//! `at=text` column is the user's own field, and a value that is not a whole
//! ISO date/time names no day.
//!
//! Cost: a value's length check is the first thing that fails for an ordinary
//! property, so examining a block is O(its raw bytes) and runs only for blocks
//! the reference index already admitted. Decoding a property value is the
//! parser's job (`Projection::properties`); this module only reads that answer
//! and locates the text it decoded, so it never re-implements the property-line
//! grammar.

use std::ops::Range;

use tine_core::config::Config;
use tine_core::date::{JournalDate, JournalFormat};
use tine_core::doc::DocBlock;
use tine_core::refs;

/// The days a query's reference targets name, prepared once per query (the
/// targets are short: the canonical page plus its alias spellings).
pub(crate) struct DateNeedles {
    days: Vec<i64>,
}

impl DateNeedles {
    pub(crate) fn of(names_norm: &[String], config: &Config) -> Self {
        let format = journal_format(config);
        let mut days: Vec<i64> = names_norm
            .iter()
            .filter_map(|name| format.parse(name))
            .map(|day| day.ordinal_key())
            .collect();
        days.sort_unstable();
        days.dedup();
        Self { days }
    }

    /// Whether one of the query's targets is this day.
    pub(crate) fn has_day(&self, day: JournalDate) -> bool {
        self.days.binary_search(&day.ordinal_key()).is_ok()
    }

    fn is_empty(&self) -> bool {
        self.days.is_empty()
    }
}

/// The graph's configured journal format: the ONE mapping between a day and the
/// page names that hold it (`JournalFormat::spellings` renders every spelling).
pub(crate) fn journal_format(config: &Config) -> JournalFormat {
    JournalFormat::new(
        config.journal_file_name_format.as_deref(),
        config.journal_page_title_format.as_deref(),
    )
}

/// One date-valued property of a block: the source text that named a day and
/// where that text sits in the block's raw source (the span every reference
/// occurrence carries). The day itself is the caller's match, not a field.
pub(crate) struct DateValueRef {
    pub(crate) value: String,
    pub(crate) range: Range<usize>,
}

/// Whether any date-valued property of `block` names one of `needles`' days.
/// The cheap answer: no span is computed, and a block without a date value
/// leaves on its first property.
pub(crate) fn names_day(block: &DocBlock, needles: &DateNeedles) -> bool {
    if needles.is_empty() {
        return false;
    }
    block
        .projection()
        .properties()
        .iter()
        .any(|(_, value)| whole_iso_day(value).is_some_and(|day| needles.has_day(day)))
}

/// The first date-valued property naming one of `needles`' days, with its span.
/// Only a block the cheap answer accepted pays for locating the value.
pub(crate) fn first_match(block: &DocBlock, needles: &DateNeedles) -> Option<DateValueRef> {
    if needles.is_empty() {
        return None;
    }
    let raw = block.raw();
    for (key, value) in block.projection().properties() {
        let Some(day) = whole_iso_day(value) else {
            continue;
        };
        if !needles.has_day(day) {
            continue;
        }
        if let Some(range) = value_range(raw, key, value) {
            return Some(DateValueRef {
                value: value.clone(),
                range,
            });
        }
    }
    None
}

/// Every page name a block's date values name, in the reference index's own
/// spelling (`refs::page_key`, namespace refs included) — the projection the
/// parser-owned explicit names use, so the index admits the page that holds the
/// record without any query-time walk of it.
pub(crate) fn date_reference_names(block: &DocBlock, format: &JournalFormat) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for (_, value) in block.projection().properties() {
        let Some(day) = whole_iso_day(value) else {
            continue;
        };
        for spelling in format.spellings(day) {
            out.extend(refs::namespace_refs(&spelling).map(refs::page_key));
        }
    }
    out
}

/// The day a value names when the WHOLE value is an ISO date or datetime, with
/// in-range fields. `None` for anything else — including text that merely
/// starts with a date, which is not a date value.
///
/// The shape is ASCII, so this reads a byte view; the one part that must be a
/// string (the day for `from_file_stem`) is probed through `str::get` rather
/// than indexed by length (I-4/I-22: a byte length does not prove a boundary).
pub(crate) fn whole_iso_day(value: &str) -> Option<JournalDate> {
    let text = value.trim();
    let bytes = text.as_bytes();
    if bytes.len() < 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return None;
    }
    if !digits(&bytes[..4]) || !digits(&bytes[5..7]) || !digits(&bytes[8..10]) {
        return None;
    }
    let day = JournalDate::from_file_stem(text.get(..10)?)?;
    if bytes.len() == 10 {
        return Some(day);
    }
    if bytes[10] != b' ' && bytes[10] != b'T' {
        return None;
    }
    let (hours, minutes, seconds) = match bytes.len() - 11 {
        5 => (bytes.get(11..13)?, bytes.get(14..16)?, None),
        8 => (
            bytes.get(11..13)?,
            bytes.get(14..16)?,
            Some(bytes.get(17..19)?),
        ),
        _ => return None,
    };
    if bytes.get(13) != Some(&b':') || !digits(hours) || !digits(minutes) {
        return None;
    }
    if let Some(seconds) = seconds {
        if bytes.get(16) != Some(&b':') || !digits(seconds) || number(seconds) > 59 {
            return None;
        }
    }
    (number(hours) <= 23 && number(minutes) <= 59).then_some(day)
}

/// Where a decoded property value sits in the block's raw source: the first
/// occurrence after its own key, so a value that appears twice elsewhere in the
/// block cannot move the span. `None` when the raw text does not hold the
/// decoded spelling — no occurrence beats a wrong one.
fn value_range(raw: &str, key: &str, value: &str) -> Option<Range<usize>> {
    if value.is_empty() {
        return None;
    }
    let from = raw
        .find(key)
        .map_or(0, |at| at.saturating_add(key.len()).min(raw.len()));
    let at = raw.get(from..)?.find(value)? + from;
    Some(at..at + value.len())
}

fn digits(bytes: &[u8]) -> bool {
    !bytes.is_empty() && bytes.iter().all(u8::is_ascii_digit)
}

fn number(bytes: &[u8]) -> u32 {
    bytes
        .iter()
        .fold(0u32, |acc, byte| acc * 10 + u32::from(byte - b'0'))
}

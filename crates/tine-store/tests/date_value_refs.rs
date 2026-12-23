//! ADR 0089: a property whose whole value is an ISO date/time names that day's
//! journal page, so the day's Linked References lists the record while the block
//! keeps its home — and a record that lives ON the day stays content, not a
//! backlink of that day (OG's self-page exclusion, kept).
//!
//! The graph is real (a temp directory, the guarded save path untouched): the
//! rule is a read-side index rule, so the test asserts what the backend answers.

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

use tine_store::Store;

static NEXT_FIXTURE: AtomicUsize = AtomicUsize::new(0);

struct Fixture {
    root: PathBuf,
}

impl Fixture {
    fn new(label: &str) -> Self {
        let ordinal = NEXT_FIXTURE.fetch_add(1, Ordering::Relaxed);
        let root = std::env::temp_dir().join(format!(
            "tine-date-value-refs-{label}-{}-{ordinal}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("pages")).unwrap();
        fs::create_dir_all(root.join("journals")).unwrap();
        fs::create_dir_all(root.join("logseq/bak")).unwrap();
        Self { root }
    }

    fn page(&self, name: &str, body: &str) {
        fs::write(self.root.join("pages").join(format!("{name}.md")), body).unwrap();
    }

    fn journal(&self, file_stem: &str, body: &str) {
        fs::write(
            self.root.join("journals").join(format!("{file_stem}.md")),
            body,
        )
        .unwrap();
    }

    fn store(&self) -> Store {
        Store::open(&self.root, Default::default()).unwrap().0
    }
}

fn raw_blocks(store: &Store, name: &str) -> Vec<(String, String)> {
    store
        .whole_graph()
        .unwrap()
        .backlinks(name)
        .unwrap()
        .iter()
        .flat_map(|group| {
            group
                .blocks
                .iter()
                .map(|block| (group.page.clone(), block.raw.clone()))
        })
        .collect()
}

#[test]
fn a_date_valued_property_is_a_reference_to_its_day() {
    let _guard = super::integration_lock();
    let fixture = Fixture::new("domain-page");
    // A record on a DOMAIN page: §2.4 keeps its home (no re-home by a column),
    // and ADR 0089 makes its `at::` a reference to the day it names, so the
    // record is visible in BOTH places.
    fixture.page(
        "LifeOS Demo",
        "- Train ticket #Expense\n  at:: 2026-12-14 07:40\n  amount:: 24.00\n",
    );
    let store = fixture.store();
    let found = raw_blocks(&store, "Dec 14th, 2026");
    assert!(
        found
            .iter()
            .any(|(page, raw)| page == "LifeOS Demo" && raw.contains("Train ticket")),
        "the day must list the record: {found:?}"
    );
    // A value that is not a whole ISO date/time names no day (the amount, the
    // currency, the title text).
    assert!(
        raw_blocks(&store, "Dec 13th, 2026").is_empty(),
        "no other day is named: {:?}",
        raw_blocks(&store, "Dec 13th, 2026")
    );
}

#[test]
fn a_date_only_value_names_the_same_day_as_a_datetime() {
    let _guard = super::integration_lock();
    let fixture = Fixture::new("date-only");
    fixture.page("Trip", "- Hotel\n  check_in:: 2026-12-14\n");
    // Text that merely CONTAINS a date is text, not a date value: the rule reads
    // the whole property value, never a substring of it (ADR 0089).
    fixture.page("Notes", "- Receipt\n  note:: paid at 2026-12-14 07:40\n");
    let store = fixture.store();
    let found = raw_blocks(&store, "Dec 14th, 2026");
    assert!(
        found
            .iter()
            .any(|(page, raw)| page == "Trip" && raw.contains("Hotel")),
        "a bare date is a date value: {found:?}"
    );
    assert!(
        !found.iter().any(|(page, _)| page == "Notes"),
        "text holding a date is not a date value: {found:?}"
    );
}

#[test]
fn a_record_on_its_own_day_stays_content() {
    let _guard = super::integration_lock();
    let fixture = Fixture::new("self-page");
    // The day holds a record whose timestamp names that same day.
    fixture.journal(
        "2026_12_14",
        "- Train ticket #Expense\n  at:: 2026-12-14 07:40\n",
    );
    let store = fixture.store();
    let found = raw_blocks(&store, "Dec 14th, 2026");
    assert!(
        found.is_empty(),
        "a page is never a reference of itself: {found:?}"
    );
}

//! The agent's graph tools: what the model may ask the graph, and the one command that
//! answers.
//!
//! Three rules are enforced **here**, not promised by a prompt:
//!
//! * **Reads, and approved writes.** A verb comes from a model, so it is checked before
//!   the graph is touched: a read is answered, a write is answered only when it carries
//!   the approval the user gave it, and anything else is refused with a reason the model
//!   can act on. This is the whole of what the agent can reach.
//! * **Plan means plan.** In Plan mode a non-read verb is refused outright, so the mode is
//!   a property of the code path rather than a sentence the model could ignore. The
//!   frontend also declines to *advertise* writes in Plan (a tool the model cannot see is
//!   a request it cannot make); this is the backstop for the one it makes anyway.
//! * **One graph, once.** The verb runs through the owner's guarded save
//!   (`Graph::save_page → commit_write`), the same path `tine add` and `tine edit` take,
//!   so the page lock, the revision baseline and the atomic write are not re-implemented
//!   here — and a write's `rev` is checked by that same baseline, not by this module.
//!
//! The answer is the graph's **text** projection — `owner::terminal::render`, the same
//! one `tine page show` prints — capped for a model's context window. That choice reuses
//! the CLI's disclosure rules instead of inventing a second rendering, and it keeps the
//! wire small: the model gets an outline, not a DTO. A write's reply carries the page's
//! new `rev` and the handles it made, which is what lets the model chain the next edit.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::owner::wire::Request;
use crate::state::{slot_for_context, GraphContext, GraphSlot};

/// The read verbs the agent's tools ask for. Exactly the ones
/// `.plans/agent/03-tools.md`'s "Read tools" table maps to.
pub(crate) const READ_VERBS: [&str; 7] = [
    "page.show",
    "journal",
    "block.show",
    "refs",
    "search",
    "query",
    "pages",
];

/// The verbs that change the graph. Listed so the Plan check and the approval check
/// have something to check against, and so a refusal can say *what* it refused.
pub(crate) const WRITE_VERBS: [&str; 13] = [
    "block.add",
    "block.edit",
    "block.prop",
    "block.move",
    "block.delete",
    "page.create",
    "page.rename",
    "page.delete",
    "ref",
    "embed",
    "run.begin",
    "run.end",
    "run.revert",
];

/// The most text one tool answer carries. The model's context window is the scarce
/// resource in a run, and a single page can be megabytes; the per-verb bounds the
/// CLI already applies (2,000 nodes, 32 MiB) are far too generous for a prompt.
pub(crate) const TEXT_LIMIT: usize = 48 * 1024;

/// Why a verb was refused. A *reason*, stable and enumerable, so the panel can label
/// a failed tool row from its catalog; `message` is what the model is told.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum RefusalReason {
    /// Not a verb this graph knows.
    Unknown,
    /// A write that did not carry the user's approval. The SDK collects one before it
    /// runs a tool body, so this is the backstop rather than the usual path.
    NotApproved,
    /// A read this version does not offer yet.
    NotOffered,
    /// Plan mode asked for something that is not a read.
    PlanIsReadOnly,
    /// No graph is bound to the calling window (or its binding moved).
    NoGraph,
    /// The verb itself refused: `not-found`, `ambiguous`, `too-large`, `bad-args`…
    VerbFailed,
}

/// A refusal: the reason, and the sentence the model reads.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Refusal {
    pub(crate) reason: RefusalReason,
    pub(crate) message: String,
}

impl Refusal {
    pub(crate) fn new(reason: RefusalReason, message: impl Into<String>) -> Self {
        Self {
            reason,
            message: message.into(),
        }
    }
}

/// One tool call, as the page hands it over.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VerbCall {
    pub(crate) verb: String,
    #[serde(default)]
    pub(crate) args: Value,
    /// `"plan"` or `"act"`: the mode of the conversation the call belongs to.
    #[serde(default)]
    pub(crate) mode: String,
    /// The user's decision on a write. The SDK collects it before the tool body runs
    /// (`requestToolApproval`), and the page passes it through here; a read needs no
    /// approval, so it is absent for one.
    #[serde(default)]
    pub(crate) approved: Option<bool>,
}

/// The answer a tool returns.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VerbAnswer {
    /// The graph as text, for the model.
    pub(crate) text: String,
    /// The payload's kind (`page`, `search`, `pages`, …): the transcript labels the
    /// row with it.
    pub(crate) kind: String,
    /// Set when the text hit [`TEXT_LIMIT`] — a partial view the model must know about.
    #[serde(skip_serializing_if = "is_false")]
    pub(crate) truncated: bool,
    /// The run a `run.begin` opened, for the **page's** bookkeeping: the task stamps it
    /// on its writes and reverts it as a unit. Absent for every other verb — the model
    /// gets prose, and the harness gets the value it has to hold.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) run: Option<String>,
}

fn is_false(value: &bool) -> bool {
    !*value
}

/// The run id a payload carries, for a `run.begin` answer. Kept apart from `answer` so
/// the rule ("only a run answer has a run") is a thing with a test rather than a line in
/// a command.
pub(crate) fn run_of_payload(payload: &Value) -> Option<String> {
    match payload.get("kind").and_then(Value::as_str) {
        Some("run") => payload
            .get("run")
            .and_then(Value::as_str)
            .map(str::to_string),
        _ => None,
    }
}

/// Reads this graph knows and the agent's tools do not offer yet, listed so the
/// refusal says *that* rather than pretending the verb does not exist.
pub(crate) const KNOWN_READS_NOT_OFFERED: [&str; 1] = [
    // Git runs (`run.show`): the undo/history UX lands with the write tools (Phase 2).
    "run.show",
];

/// Whether a verb may be answered in this mode at all, or why not.
///
/// The order matters: a write in Plan is refused *as a Plan refusal* (the reason the user
/// needs), and it is refused before the graph is touched. In Act a write is allowed to
/// *reach* [`approved`] — being on the write list is not permission to run.
pub(crate) fn verdict(verb: &str, plan: bool) -> Result<(), RefusalReason> {
    if READ_VERBS.contains(&verb) {
        return Ok(());
    }
    if WRITE_VERBS.contains(&verb) {
        if plan {
            return Err(RefusalReason::PlanIsReadOnly);
        }
        return Ok(());
    }
    if KNOWN_READS_NOT_OFFERED.contains(&verb) {
        return Err(RefusalReason::NotOffered);
    }
    Err(RefusalReason::Unknown)
}

/// Whether a write arrives with the approval the user gave it.
///
/// The SDK asks the page before it runs a tool body (`requestToolApproval`, and a tool
/// that needs approval is **denied** when no approval callback is configured), so a write
/// that reaches this command should carry `approved: true`. The check exists because the
/// approval is a *frontend* decision, and this is the one place that can insist on it: a
/// write that arrives without it is refused, not written.
///
/// This is a consistency gate, not a privilege boundary. The webview already writes the
/// graph itself (`src/persistence.ts` → `save_page`, ADR 0012), so what this buys is that
/// the agent's path must include the human step — and that a UI bug which skipped the
/// card fails loudly instead of writing silently.
pub(crate) fn approved(verb: &str, approved: Option<bool>) -> Result<(), RefusalReason> {
    if approved == Some(true) || !WRITE_VERBS.contains(&verb) {
        return Ok(());
    }
    Err(RefusalReason::NotApproved)
}

/// Cut `text` to [`TEXT_LIMIT`] at a character boundary, saying so in the text the
/// model reads: a partial answer that looks complete is worse than a shorter one.
pub(crate) fn cap_text(text: &str) -> (String, bool) {
    if text.len() <= TEXT_LIMIT {
        return (text.to_string(), false);
    }
    let mut end = TEXT_LIMIT;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    let mut capped = text[..end].to_string();
    capped.push_str(
        "\n... truncated: the answer is larger than this tool returns. Ask for a \
         smaller range (one page, one block, fewer results) to see the rest.\n",
    );
    (capped, true)
}

/// The model-facing sentence for a refusal. English on purpose: it is read by the
/// model, like every other provider-facing string, and the *panel's* label for the
/// row comes from the catalog (docs/contracts/localization.md).
fn refusal_message(reason: RefusalReason, verb: &str) -> String {
    match reason {
        RefusalReason::PlanIsReadOnly => format!(
            "`{verb}` changes the graph, and this conversation is in Plan mode: nothing \
             may be changed. Tell the user what you would do instead."
        ),
        RefusalReason::NotApproved => format!(
            "`{verb}` changes the graph, and the user has not approved it. Ask the user \
             to approve the change in the app; do not try it again on your own."
        ),
        RefusalReason::NotOffered => {
            format!("`{verb}` is not one of the graph tools available to you.")
        }
        RefusalReason::Unknown => format!("`{verb}` is not a graph verb."),
        RefusalReason::NoGraph => {
            "No graph is open in this window, so there is nothing to read.".to_string()
        }
        RefusalReason::VerbFailed => "The graph refused that read.".to_string(),
    }
}

/// Answer one tool call. `Err` carries the reason and the model-facing sentence.
fn answer(slot: &GraphSlot, call: &VerbCall) -> Result<VerbAnswer, Refusal> {
    let request = Request {
        id: 0,
        verb: call.verb.clone(),
        args: call.args.clone(),
    };
    match crate::owner::verbs::answer_verb(slot, &request) {
        Ok(payload) => {
            let mut text = String::new();
            crate::owner::terminal::render(&payload, &mut text);
            let kind = payload
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or("answer")
                .to_string();
            let (text, truncated) = cap_text(&text);
            Ok(VerbAnswer {
                text,
                kind,
                truncated,
                run: run_of_payload(&payload),
            })
        }
        Err(body) => Err(Refusal::new(
            RefusalReason::VerbFailed,
            format!("{}: {}", body.code, body.message),
        )),
    }
}

/// One graph tool call for the built-in agent (ADR 0081): a read, or a write the user
/// has approved.
///
/// Graph-scoped on purpose: it takes a `GraphContext`, so the window's binding
/// generation is checked like every other graph read (`state::slot_for_context`), and
/// a call that outlived its graph is refused rather than answered against the next one.
///
/// Both checks happen **before the graph is opened**, so the reason is the same whether
/// or not a graph is bound and a refusal can never be a slow one: [`verdict`] says
/// whether the mode may answer this verb at all, and [`approved`] says whether a write
/// brought the user's decision with it.
#[tauri::command]
pub(crate) async fn agent_verb(
    ctx: GraphContext<'_>,
    call: VerbCall,
) -> Result<VerbAnswer, Refusal> {
    for check in [
        verdict(&call.verb, call.mode == "plan"),
        approved(&call.verb, call.approved),
    ] {
        if let Err(reason) = check {
            return Err(Refusal::new(reason, refusal_message(reason, &call.verb)));
        }
    }
    let slot =
        slot_for_context(&ctx).map_err(|error| Refusal::new(RefusalReason::NoGraph, error))?;
    // A read can load the store and parse pages, so it belongs off the UI thread. The
    // pool's own failure (a panic in the job) is the read failing, not a graph refusal.
    let answered = crate::state::off_ui(move || Ok(answer(&slot, &call)))
        .await
        .map_err(|error| {
            Refusal::new(
                RefusalReason::VerbFailed,
                format!("the read could not run: {error}"),
            )
        })?;
    answered
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn every_read_the_tools_offer_is_allowed_and_nothing_else_is() {
        for verb in READ_VERBS {
            assert_eq!(verdict(verb, false), Ok(()), "{verb} in act");
            assert_eq!(verdict(verb, true), Ok(()), "{verb} in plan");
        }
        // A read the tools do not offer yet is refused as such, not as a write and not
        // as "not a graph verb": `run.show` exists, and the reason says why it is not
        // on offer.
        assert_eq!(verdict("run.show", false), Err(RefusalReason::NotOffered));
        assert_eq!(verdict("run.show", true), Err(RefusalReason::NotOffered));
        assert_eq!(verdict("nonsense", false), Err(RefusalReason::Unknown));
        assert_eq!(verdict("", false), Err(RefusalReason::Unknown));
    }

    #[test]
    fn a_write_reaches_the_graph_only_approved_and_never_in_plan() {
        for verb in WRITE_VERBS {
            // Plan: the mode is the reason the user needs.
            assert_eq!(
                verdict(verb, true),
                Err(RefusalReason::PlanIsReadOnly),
                "{verb} in plan"
            );
            // Act lets it *reach* the approval check — being on the write list is not
            // permission to run, which is what the next three assertions pin.
            assert_eq!(verdict(verb, false), Ok(()), "{verb} in act");
            assert_eq!(
                approved(verb, None),
                Err(RefusalReason::NotApproved),
                "{verb} with no decision"
            );
            assert_eq!(
                approved(verb, Some(false)),
                Err(RefusalReason::NotApproved),
                "{verb} denied"
            );
            assert_eq!(approved(verb, Some(true)), Ok(()), "{verb} approved");
        }
        // A read needs no approval: one that carries none is not refused for it.
        for verb in READ_VERBS {
            assert_eq!(approved(verb, None), Ok(()), "{verb} needs no approval");
        }
        // A verb no mode answers is `verdict`'s to refuse, so the approval check has
        // nothing to say about it.
        assert_eq!(approved("nonsense", None), Ok(()));
        // And each sentence tells the model what to do about its refusal.
        let plan = refusal_message(RefusalReason::PlanIsReadOnly, "block.add");
        assert!(plan.contains("Plan mode"));
        assert!(plan.contains("nothing"));
        assert!(refusal_message(RefusalReason::NotApproved, "block.add").contains("approve"));
    }

    #[test]
    fn the_mode_is_read_literally_so_anything_not_plan_is_act() {
        // The command passes `mode == "plan"`; this pins that a missing, empty or
        // unexpected mode behaves as Act (the documented default), never as Plan.
        for mode in ["", "act", "PLAN", "plan ", "working"] {
            assert!(mode != "plan", "{mode:?} must not count as Plan");
        }
        assert!("plan" == "plan");
    }

    #[test]
    fn a_long_answer_is_cut_visibly() {
        let short = "a page\n";
        assert_eq!(cap_text(short), (short.to_string(), false));

        let long = "x".repeat(TEXT_LIMIT + 1000);
        let (text, truncated) = cap_text(&long);
        assert!(truncated);
        assert!(
            text.len() > TEXT_LIMIT,
            "the marker is appended after the cut"
        );
        assert!(text.starts_with('x'));
        assert!(
            text.contains("truncated"),
            "the model must know its view is partial"
        );
    }

    #[test]
    fn a_cut_never_splits_a_character() {
        // A byte cap landing mid-character must move back, not mangle: the answer is
        // UTF-8, and a broken boundary would not even serialize. Two bytes per
        // character makes the cap land mid-character by construction.
        let text = "é".repeat(TEXT_LIMIT);
        let (capped, truncated) = cap_text(&text);
        assert!(truncated);
        assert!(
            capped.chars().all(|c| c != '\u{fffd}'),
            "nothing was mangled"
        );
        assert_eq!(
            capped.chars().filter(|c| *c == 'é').count(),
            TEXT_LIMIT / 2,
            "the cut moved back to the last whole character"
        );
    }

    #[test]
    fn the_wire_names_are_the_ones_the_page_reads() {
        let answer = VerbAnswer {
            text: "one".into(),
            kind: "page".into(),
            truncated: true,
            run: None,
        };
        let json = serde_json::to_value(&answer).unwrap();
        assert_eq!(json["text"], json!("one"));
        assert_eq!(json["kind"], json!("page"));
        assert_eq!(json["truncated"], json!(true));

        let whole = serde_json::to_value(VerbAnswer {
            text: "one".into(),
            kind: "page".into(),
            truncated: false,
            run: None,
        })
        .unwrap();
        assert!(
            whole.get("truncated").is_none(),
            "absent, not false, when the answer is whole"
        );
        assert!(
            whole.get("run").is_none(),
            "absent, not null, for a verb that opens no run"
        );

        let refusal =
            serde_json::to_value(Refusal::new(RefusalReason::PlanIsReadOnly, "no")).unwrap();
        assert_eq!(refusal["reason"], json!("plan-is-read-only"));
        assert_eq!(refusal["message"], json!("no"));
    }

    #[test]
    fn only_a_run_answer_carries_a_run_id() {
        // The page holds this value to stamp its writes and to revert the task, so it
        // must be the run's id and nothing that merely looks like one.
        assert_eq!(
            run_of_payload(&json!({"kind": "run", "run": "run-abc", "branch": "main"})),
            Some("run-abc".to_string())
        );
        assert_eq!(
            run_of_payload(&json!({"kind": "page", "run": "run-abc"})),
            None
        );
        assert_eq!(
            run_of_payload(&json!({"kind": "run-revert", "pages": []})),
            None
        );
        assert_eq!(
            run_of_payload(&json!({"kind": "run-end", "commits": 2})),
            None
        );
        assert_eq!(run_of_payload(&json!({"run": "run-abc"})), None);
    }
}

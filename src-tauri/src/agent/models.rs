//! The OpenRouter model catalogue: what the panel's picker lists, and the context
//! window the token meter measures against.
//!
//! Two facts about this endpoint shape the design. It is **public** — no key is
//! attached, so the picker works before a key is saved (and the key never leaves
//! the app more often than a model call needs it). And it is **large** — a few
//! hundred entries, a megabyte or two of JSON — so the reply is trimmed to the
//! fields the UI can show, and cached in memory for the session rather than
//! re-fetched every time the picker opens.
//!
//! Parsing is a pure function with a test, so the wire format (which changes
//! upstream without notice) is the only thing a failure can be about.

use serde::Serialize;
use serde_json::Value;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// The catalogue endpoint. Documented as usable without authentication.
pub(crate) const MODELS_URL: &str = "https://openrouter.ai/api/v1/models";

/// How long a cached catalogue is trusted. The list changes rarely, and the panel
/// re-asks every time the picker opens.
const CACHE_TTL: Duration = Duration::from_secs(6 * 60 * 60);
/// The catalogue is one request, but a slow network should not hang the picker for
/// a user-visible eternity.
const FETCH_TIMEOUT: Duration = Duration::from_secs(30);
/// A hostile or broken gateway must not fill memory before we can parse it.
const BODY_LIMIT: usize = 8 * 1024 * 1024;
/// How many models are listed. The catalogue is a few hundred entries; the cap is
/// a guard on a list that grows, not a filter anyone should hit.
const MAX_MODELS: usize = 500;

/// One model, trimmed to what the picker and the meter need.
///
/// Field names are camelCase on the wire (`feature_state_serializes_…` sets the same
/// precedent); prices are USD per **token**, exactly as the provider reports them.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ModelSummary {
    pub(crate) id: String,
    pub(crate) name: String,
    /// The provider's context window; absent when it did not report one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) context_length: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) prompt_price: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) completion_price: Option<f64>,
    /// Accepts image input. The panel warns when an image is attached to a model
    /// that cannot see it, which is a refusal the provider would otherwise make.
    pub(crate) vision: bool,
    /// Accepts tool definitions (Phase 2's graph tools need this).
    pub(crate) tools: bool,
}

/// The number a payload field holds, whether it arrived as a JSON number or as the
/// decimal string OpenRouter prices things with.
fn number(value: Option<&Value>) -> Option<f64> {
    match value {
        Some(Value::Number(number)) => number.as_f64(),
        Some(Value::String(text)) => text.trim().parse::<f64>().ok(),
        _ => None,
    }
}

/// Whether a JSON array of strings contains `wanted`.
fn lists(value: Option<&Value>, wanted: &str) -> bool {
    value
        .and_then(Value::as_array)
        .is_some_and(|items| items.iter().any(|item| item.as_str() == Some(wanted)))
}

/// One catalogue entry → one summary. `None` when it has no id, which is the only
/// field the picker cannot work without.
fn summarize(entry: &Value) -> Option<ModelSummary> {
    let id = entry.get("id")?.as_str()?.trim();
    if id.is_empty() {
        return None;
    }
    let architecture = entry.get("architecture");
    let pricing = entry.get("pricing");
    Some(ModelSummary {
        id: id.to_string(),
        // A missing display name falls back to the id rather than to a blank row.
        name: entry
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .unwrap_or(id)
            .to_string(),
        context_length: entry.get("context_length").and_then(Value::as_u64),
        prompt_price: number(pricing.and_then(|pricing| pricing.get("prompt"))),
        completion_price: number(pricing.and_then(|pricing| pricing.get("completion"))),
        vision: lists(
            architecture.and_then(|architecture| architecture.get("input_modalities")),
            "image",
        ),
        tools: lists(entry.get("supported_parameters"), "tools"),
    })
}

/// A `GET /api/v1/models` body → the summaries, in the order the provider listed
/// them (its own relevance order, which the picker keeps).
pub(crate) fn parse_catalogue(body: &str) -> Result<Vec<ModelSummary>, String> {
    let parsed: Value = serde_json::from_str(body)
        .map_err(|error| format!("The model list was not JSON: {error}"))?;
    let entries = parsed
        .get("data")
        .and_then(Value::as_array)
        .ok_or("The model list carried no `data` array")?;
    let models: Vec<ModelSummary> = entries
        .iter()
        .filter_map(summarize)
        .take(MAX_MODELS)
        .collect();
    if models.is_empty() {
        return Err("The model list was empty".to_string());
    }
    Ok(models)
}

/// A cached catalogue, and when it was fetched.
struct Cached {
    fetched_at: Instant,
    models: Vec<ModelSummary>,
}

fn cache() -> &'static Mutex<Option<Cached>> {
    static CACHE: OnceLock<Mutex<Option<Cached>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

/// The cached list, when it is still fresh.
fn fresh_cache() -> Option<Vec<ModelSummary>> {
    let guard = cache().lock().ok()?;
    let cached = guard.as_ref()?;
    (cached.fetched_at.elapsed() < CACHE_TTL).then(|| cached.models.clone())
}

fn store(models: Vec<ModelSummary>) {
    if let Ok(mut guard) = cache().lock() {
        *guard = Some(Cached {
            fetched_at: Instant::now(),
            models,
        });
    }
}

/// Fetch the catalogue, or answer from a fresh cache.
///
/// A failure is a plain sentence, because it can only be shown to the user (the
/// picker also offers a free-text model id, so a refusal here is not fatal).
pub(crate) async fn catalogue() -> Result<Vec<ModelSummary>, String> {
    if let Some(models) = fresh_cache() {
        return Ok(models);
    }
    let client = reqwest::Client::builder()
        .timeout(FETCH_TIMEOUT)
        .build()
        .map_err(|error| format!("Could not start the model-list request: {error}"))?;
    let response = client
        .get(MODELS_URL)
        .header("x-title", super::protocol::APP_TITLE)
        .send()
        .await
        .map_err(|error| format!("Could not reach OpenRouter: {error}"))?;
    let status = response.status();
    if !status.is_success() {
        // The body is the authority on the reason; the status is the fallback.
        let body = super::stream::read_capped(response, BODY_LIMIT).await;
        let detail = body.trim().chars().take(200).collect::<String>();
        return Err(if detail.is_empty() {
            format!("OpenRouter answered HTTP {status} for its model list")
        } else {
            format!("OpenRouter answered HTTP {status}: {detail}")
        });
    }
    let body = super::stream::read_capped(response, BODY_LIMIT).await;
    let models = parse_catalogue(&body)?;
    store(models.clone());
    Ok(models)
}

/// The model list for the picker, and the context window for the token meter.
///
/// Read-only and safe to call with the feature off: it touches no secret and no
/// graph. It is the one agent command a user can run before pasting a key.
#[tauri::command]
pub(crate) async fn agent_models_catalog() -> Result<Vec<ModelSummary>, String> {
    catalogue().await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A body shaped like the documented one: two models, one of them priced as a
    /// string and image-capable, the other bare.
    fn body() -> String {
        json!({
            "data": [
                {
                    "id": "anthropic/claude-sonnet-4.5",
                    "name": "Claude Sonnet 4.5",
                    "context_length": 200000,
                    "pricing": { "prompt": "0.000003", "completion": "0.000015" },
                    "supported_parameters": ["tools", "temperature"],
                    "architecture": { "input_modalities": ["text", "image"] }
                },
                { "id": "openrouter/auto", "name": "Auto Router" }
            ]
        })
        .to_string()
    }

    #[test]
    fn a_catalogue_entry_becomes_what_the_picker_shows() {
        let models = parse_catalogue(&body()).unwrap();
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].id, "anthropic/claude-sonnet-4.5");
        assert_eq!(models[0].name, "Claude Sonnet 4.5");
        assert_eq!(models[0].context_length, Some(200_000));
        assert_eq!(models[0].prompt_price, Some(0.000003));
        assert_eq!(models[0].completion_price, Some(0.000015));
        assert!(models[0].vision, "input_modalities carried image");
        assert!(models[0].tools, "supported_parameters carried tools");
        // Provider order is kept, and a model without extras still lists.
        assert_eq!(models[1].id, "openrouter/auto");
        assert_eq!(models[1].context_length, None);
        assert!(!models[1].vision);
        assert!(!models[1].tools);
    }

    #[test]
    fn a_missing_name_falls_back_to_the_id_and_an_idless_entry_is_skipped() {
        let body = json!({
            "data": [
                { "id": "  ", "name": "no id" },
                { "id": "x/y" },
            ]
        })
        .to_string();
        let models = parse_catalogue(&body).unwrap();
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].name, "x/y");
    }

    #[test]
    fn a_price_that_is_not_a_number_is_absent_rather_than_zero() {
        let body = json!({
            "data": [{ "id": "a/b", "pricing": { "prompt": "free", "completion": 12 } }]
        })
        .to_string();
        let models = parse_catalogue(&body).unwrap();
        assert_eq!(models[0].prompt_price, None);
        assert_eq!(models[0].completion_price, Some(12.0));
    }

    #[test]
    fn a_body_that_is_not_a_catalogue_is_refused_with_a_reason() {
        assert!(parse_catalogue("not json")
            .unwrap_err()
            .contains("was not JSON"));
        assert!(parse_catalogue(r#"{"models":[]}"#)
            .unwrap_err()
            .contains("no `data`"));
        assert!(parse_catalogue(r#"{"data":[]}"#)
            .unwrap_err()
            .contains("empty"));
    }

    #[test]
    fn the_catalogue_is_capped_so_a_growing_list_stays_bounded() {
        let entries: Vec<Value> = (0..MAX_MODELS + 5)
            .map(|index| json!({ "id": format!("vendor/model-{index}") }))
            .collect();
        let body = json!({ "data": entries }).to_string();
        assert_eq!(parse_catalogue(&body).unwrap().len(), MAX_MODELS);
    }

    #[test]
    fn the_wire_names_are_the_ones_the_webview_reads() {
        let model = ModelSummary {
            id: "a/b".to_string(),
            name: "A".to_string(),
            context_length: Some(1),
            prompt_price: Some(0.5),
            completion_price: None,
            vision: true,
            tools: false,
        };
        let json = serde_json::to_value(&model).unwrap();
        assert_eq!(json["id"], json!("a/b"));
        assert_eq!(json["contextLength"], json!(1));
        assert_eq!(json["promptPrice"], json!(0.5));
        assert_eq!(json["vision"], json!(true));
        assert_eq!(json["tools"], json!(false));
        assert!(
            json.get("completionPrice").is_none(),
            "absent is absent, not null"
        );
        assert!(
            json.get("context_length").is_none(),
            "wire names are camelCase"
        );
    }

    #[test]
    fn a_fresh_cache_is_served_and_an_expired_one_is_not() {
        // The cache is process-wide, so this test drives it directly rather than
        // through a network call: freshness is the only thing with a rule.
        store(vec![ModelSummary {
            id: "cached/model".to_string(),
            name: "Cached".to_string(),
            context_length: None,
            prompt_price: None,
            completion_price: None,
            vision: false,
            tools: false,
        }]);
        assert_eq!(fresh_cache().unwrap()[0].id, "cached/model");
        if let Ok(mut guard) = cache().lock() {
            *guard = Some(Cached {
                fetched_at: Instant::now() - CACHE_TTL - Duration::from_secs(1),
                models: Vec::new(),
            });
        }
        assert!(fresh_cache().is_none(), "a stale catalogue is not served");
    }
}

//! What the account has spent, asked of OpenRouter itself.
//!
//! `GET /api/v1/key` answers for this key (`limit`, `usage`, `limit_remaining`,
//! `label`, `is_free_tier`) and `GET /api/v1/credits` for the account
//! (`total_credits`, `total_usage`). The panel shows both, so "what has this cost"
//! is the provider's number rather than Tine's own tally — which only knows the
//! calls this window made, and nothing about anything else the key was used for.
//!
//! The key never crosses to the webview: the command takes no key argument, resolves
//! the same store the model call does, and returns only numbers.

use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use super::protocol::APP_TITLE;
use super::{environment_key, resolve_key, stored_key};

const KEY_URL: &str = "https://openrouter.ai/api/v1/key";
const CREDITS_URL: &str = "https://openrouter.ai/api/v1/credits";
const FETCH_TIMEOUT: Duration = Duration::from_secs(10);
const BODY_LIMIT: usize = 64 * 1024;

/// The account's standing, as OpenRouter reports it.
///
/// Every figure is optional because the endpoints omit what does not apply: a key
/// with no spend limit has no `limit`, and an account that has never bought credits
/// has no `total_credits`. An absent figure is shown as absent, never as zero.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AccountUsage {
    /// This key's spend limit, and how much of it is left, when it has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) limit: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) limit_remaining: Option<f64>,
    /// What *this key* has spent.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) usage: Option<f64>,
    /// What the whole account has bought, and spent.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) total_credits: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) total_usage: Option<f64>,
    /// The key's label, as it is set in OpenRouter's dashboard.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) label: Option<String>,
    pub(crate) is_free_tier: bool,
}

/// A JSON number that may also arrive as a string (the provider is inconsistent about
/// which it sends), and `null` for absence.
fn number(value: Option<&Value>) -> Option<f64> {
    match value? {
        Value::Number(number) => number.as_f64(),
        Value::String(text) => text.trim().parse().ok(),
        _ => None,
    }
}

fn text(value: Option<&Value>) -> Option<String> {
    value?
        .as_str()
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
}

fn flag(value: Option<&Value>) -> bool {
    value.and_then(Value::as_bool).unwrap_or(false)
}

/// A `GET /api/v1/key` body → the figures.
pub(crate) fn parse_key(body: &str) -> Result<AccountUsage, String> {
    let parsed: Value = serde_json::from_str(body)
        .map_err(|error| format!("OpenRouter's key answer was not JSON: {error}"))?;
    let data = parsed
        .get("data")
        .ok_or("OpenRouter's key answer carried no `data`")?;
    Ok(AccountUsage {
        limit: number(data.get("limit")),
        limit_remaining: number(data.get("limit_remaining")),
        usage: number(data.get("usage")),
        label: text(data.get("label")),
        is_free_tier: flag(data.get("is_free_tier")),
        ..AccountUsage::default()
    })
}

/// A `GET /api/v1/credits` body → the account's bought and spent totals.
pub(crate) fn parse_credits(body: &str) -> Result<(Option<f64>, Option<f64>), String> {
    let parsed: Value = serde_json::from_str(body)
        .map_err(|error| format!("OpenRouter's credits answer was not JSON: {error}"))?;
    let data = parsed
        .get("data")
        .ok_or("OpenRouter's credits answer carried no `data`")?;
    Ok((
        number(data.get("total_credits")),
        number(data.get("total_usage")),
    ))
}

/// One authenticated GET, its failure a plain sentence.
async fn get(client: &reqwest::Client, url: &str, key: &str) -> Result<String, String> {
    let response = client
        .get(url)
        .bearer_auth(key)
        .header("x-title", APP_TITLE)
        .send()
        .await
        .map_err(|error| format!("Could not reach OpenRouter: {error}"))?;
    let status = response.status();
    if !status.is_success() {
        let body = super::stream::read_capped(response, BODY_LIMIT).await;
        let detail = body.trim().chars().take(200).collect::<String>();
        return Err(if detail.is_empty() {
            format!("OpenRouter answered HTTP {status}")
        } else {
            format!("OpenRouter answered HTTP {status}: {detail}")
        });
    }
    Ok(super::stream::read_capped(response, BODY_LIMIT).await)
}

/// Ask OpenRouter what this key and this account have spent.
///
/// The key's own answer is required (it is what the panel labels the figure with);
/// the account's is best-effort, because a key may be allowed to spend without being
/// allowed to read the account. A missing account answer costs the total, not the
/// command.
pub(crate) async fn account_usage(key: &str) -> Result<AccountUsage, String> {
    let client = reqwest::Client::builder()
        .timeout(FETCH_TIMEOUT)
        .build()
        .map_err(|error| format!("Could not start the usage request: {error}"))?;
    let body = get(&client, KEY_URL, key).await?;
    let mut usage = parse_key(&body)?;
    if let Ok(body) = get(&client, CREDITS_URL, key).await {
        if let Ok((credits, spent)) = parse_credits(&body) {
            usage.total_credits = credits;
            usage.total_usage = spent;
        }
    }
    Ok(usage)
}

/// What this key and this OpenRouter account have spent (ADR 0081).
///
/// No graph and no webview secret: it resolves the key exactly as a model call does
/// and answers with numbers. Callable with the feature flag off, because the question
/// is about the key the user saved, not about the agent running.
#[tauri::command]
pub(crate) async fn agent_account_usage(app: tauri::AppHandle) -> Result<AccountUsage, String> {
    // Reading the store can prompt or block (a locked keychain), so it runs off the
    // UI thread. A store we cannot read is "cannot tell", not "no key".
    let handle = app.clone();
    let key = crate::state::off_ui(move || {
        let (stored, _) = stored_key(&handle)?;
        resolve_key(stored, environment_key())
            .ok_or_else(|| "No OpenRouter key is saved".to_string())
    })
    .await?
    .secret;
    account_usage(&key).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_the_documented_key_answer() {
        let body = json!({
            "data": {
                "label": "Tine desktop",
                "usage": 1.25,
                "limit": 10,
                "limit_remaining": 8.75,
                "is_free_tier": false,
                "rate_limit": { "requests": 20, "interval": "10s" }
            }
        })
        .to_string();
        let usage = parse_key(&body).unwrap();
        assert_eq!(usage.usage, Some(1.25));
        assert_eq!(usage.limit, Some(10.0));
        assert_eq!(usage.limit_remaining, Some(8.75));
        assert_eq!(usage.label.as_deref(), Some("Tine desktop"));
        assert!(!usage.is_free_tier);
    }

    #[test]
    fn an_absent_figure_stays_absent_rather_than_becoming_zero() {
        // A key with no spend limit reports `null`; showing it as "$0 of $0" would be
        // a claim the provider did not make.
        let body = json!({ "data": { "label": null, "usage": null, "limit": null } }).to_string();
        let usage = parse_key(&body).unwrap();
        assert_eq!(usage, AccountUsage::default());
        let wire = serde_json::to_value(&usage).unwrap();
        assert_eq!(wire["isFreeTier"], json!(false));
        assert!(wire.get("usage").is_none());
        assert!(wire.get("limit").is_none());
        assert!(wire.get("label").is_none());
    }

    #[test]
    fn accepts_numbers_sent_as_strings() {
        // The provider sends these both ways; a string is the same figure.
        let body = json!({ "data": { "usage": "0.5", "limit": "5" } }).to_string();
        let usage = parse_key(&body).unwrap();
        assert_eq!(usage.usage, Some(0.5));
        assert_eq!(usage.limit, Some(5.0));
    }

    #[test]
    fn reads_the_account_totals_and_tolerates_a_missing_one() {
        let body = json!({ "data": { "total_credits": 20, "total_usage": 3.5 } }).to_string();
        assert_eq!(parse_credits(&body).unwrap(), (Some(20.0), Some(3.5)));
        let empty = json!({ "data": {} }).to_string();
        assert_eq!(parse_credits(&empty).unwrap(), (None, None));
    }

    #[test]
    fn a_body_without_data_is_an_error_not_a_zero() {
        assert!(parse_key("{not json").is_err());
        assert!(parse_key("{}").is_err());
        assert!(parse_credits("[]").is_err());
    }

    #[test]
    fn the_wire_names_are_the_ones_the_panel_reads() {
        let usage = AccountUsage {
            limit: Some(10.0),
            limit_remaining: Some(8.75),
            usage: Some(1.25),
            total_credits: Some(20.0),
            total_usage: Some(3.5),
            label: Some("Tine desktop".to_string()),
            is_free_tier: false,
        };
        let wire = serde_json::to_value(&usage).unwrap();
        assert_eq!(wire["limit"], json!(10.0));
        assert_eq!(wire["limitRemaining"], json!(8.75));
        assert_eq!(wire["usage"], json!(1.25));
        assert_eq!(wire["totalCredits"], json!(20.0));
        assert_eq!(wire["totalUsage"], json!(3.5));
        assert_eq!(wire["label"], json!("Tine desktop"));
        assert_eq!(wire["isFreeTier"], json!(false));
    }
}

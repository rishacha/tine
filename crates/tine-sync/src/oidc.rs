//! OIDC authorization-code flow against Authentik (discovery + token + userinfo).
//!
//! The web UI is the only OIDC client; the git transport uses PAT/Basic. We
//! read identity from the provider's `/userinfo` endpoint (an authenticated
//! call over TLS) rather than parsing the id_token, so there is no JWT
//! signature verification to get wrong here.

use serde::Deserialize;

use crate::config::OidcConfig;

#[derive(Debug, Clone, Deserialize)]
pub struct Discovery {
    pub issuer: String,
    pub authorization_endpoint: String,
    pub token_endpoint: String,
    #[serde(default)]
    pub userinfo_endpoint: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UserInfo {
    pub sub: String,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub preferred_username: Option<String>,
    #[serde(default)]
    pub nickname: Option<String>,
}

pub struct Oidc {
    pub cfg: OidcConfig,
    pub discovery: Discovery,
    http: reqwest::Client,
}

impl Oidc {
    pub async fn discover(cfg: OidcConfig) -> anyhow::Result<Self> {
        let http = reqwest::Client::builder()
            .user_agent(concat!("tine-sync/", env!("CARGO_PKG_VERSION")))
            .build()?;
        // cfg.issuer always ends with '/'.
        let url = format!("{}.well-known/openid-configuration", cfg.issuer);
        let discovery: Discovery = http
            .get(&url)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        tracing::info!(issuer = %discovery.issuer, "OIDC discovery ok");
        Ok(Self {
            cfg,
            discovery,
            http,
        })
    }

    /// The provider authorize URL to redirect the browser to.
    pub fn authorize_url(&self, state: &str, nonce: &str) -> String {
        let mut url = url::Url::parse(&self.discovery.authorization_endpoint)
            .expect("valid authorization endpoint");
        url.query_pairs_mut()
            .append_pair("response_type", "code")
            .append_pair("client_id", &self.cfg.client_id)
            .append_pair("redirect_uri", &self.cfg.redirect_url)
            .append_pair("scope", &self.cfg.scopes.join(" "))
            .append_pair("state", state)
            .append_pair("nonce", nonce);
        url.to_string()
    }

    /// Exchange an authorization code for an access token.
    pub async fn exchange_code(&self, code: &str) -> anyhow::Result<String> {
        #[derive(Deserialize)]
        struct TokenResponse {
            access_token: String,
        }
        let response: TokenResponse = self
            .http
            .post(&self.discovery.token_endpoint)
            .form(&[
                ("grant_type", "authorization_code"),
                ("code", code),
                ("redirect_uri", self.cfg.redirect_url.as_str()),
                ("client_id", self.cfg.client_id.as_str()),
                ("client_secret", self.cfg.client_secret.as_str()),
            ])
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(response.access_token)
    }

    /// Fetch the authenticated user's identity.
    pub async fn userinfo(&self, access_token: &str) -> anyhow::Result<UserInfo> {
        let endpoint = self
            .discovery
            .userinfo_endpoint
            .as_ref()
            .ok_or_else(|| anyhow::anyhow!("provider has no userinfo_endpoint"))?;
        let info: UserInfo = self
            .http
            .get(endpoint)
            .bearer_auth(access_token)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(info)
    }
}

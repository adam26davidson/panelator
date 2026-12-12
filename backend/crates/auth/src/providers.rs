//! The two providers' endpoints and what is read from them (spec 231 AC-8 to AC-10).

use hyper::Method;
use serde::Deserialize;

use crate::http::HttpClient;
use crate::store::Provider;

/// One provider's endpoints.
#[derive(Clone, Debug)]
pub struct Endpoints {
    /// Where the person is sent to sign in.
    pub authorize: String,
    /// Where the code is exchanged.
    pub token: String,
    /// Google's userinfo, GitHub's `GET /user`.
    pub user: String,
    /// GitHub's `GET /user/emails`; unused for Google.
    pub emails: String,
}

/// The endpoints of Google and GitHub. [`Providers::real`] is the only value the binary uses; the
/// tests point both at a stand-in on loopback.
#[derive(Clone, Debug)]
pub struct Providers {
    /// Google's endpoints.
    pub google: Endpoints,
    /// GitHub's endpoints.
    pub github: Endpoints,
}

impl Providers {
    /// The real endpoints.
    #[must_use]
    pub fn real() -> Self {
        Self {
            google: Endpoints {
                authorize: "https://accounts.google.com/o/oauth2/v2/auth".into(),
                token: "https://oauth2.googleapis.com/token".into(),
                user: "https://openidconnect.googleapis.com/v1/userinfo".into(),
                emails: String::new(),
            },
            github: Endpoints {
                authorize: "https://github.com/login/oauth/authorize".into(),
                token: "https://github.com/login/oauth/access_token".into(),
                user: "https://api.github.com/user".into(),
                emails: "https://api.github.com/user/emails".into(),
            },
        }
    }

    /// The endpoints of `provider`.
    #[must_use]
    pub fn of(&self, provider: Provider) -> &Endpoints {
        match provider {
            Provider::Google => &self.google,
            Provider::Github => &self.github,
        }
    }
}

/// The scopes asked of `provider`.
#[must_use]
pub fn scopes(provider: Provider) -> &'static str {
    match provider {
        Provider::Google => "openid email",
        Provider::Github => "read:user user:email",
    }
}

/// The person a provider vouches for: the provider's id for them and a verified address, if any.
#[derive(Debug, PartialEq, Eq)]
pub struct Person {
    /// The provider's id for the person.
    pub subject: String,
    /// The verified address, when there is one.
    pub verified_email: Option<String>,
}

/// Why the exchange or the read failed.
#[derive(Debug, PartialEq, Eq)]
pub struct ProviderFailure;

#[derive(Deserialize)]
struct TokenAnswer {
    access_token: String,
}

/// Exchanges `code` and reads the person. The access token is used for these reads only.
pub(crate) async fn exchange_and_read(
    http: &HttpClient,
    endpoints: &Endpoints,
    provider: Provider,
    client: (&str, &str),
    redirect_uri: &str,
    code: &str,
    verifier: &str,
) -> Result<Person, ProviderFailure> {
    let (status, body) = http
        .send(
            Method::POST,
            &endpoints.token,
            &[("accept", "application/json".into())],
            Some(vec![
                ("grant_type", "authorization_code".into()),
                ("code", code.into()),
                ("redirect_uri", redirect_uri.into()),
                ("client_id", client.0.into()),
                ("client_secret", client.1.into()),
                ("code_verifier", verifier.into()),
            ]),
        )
        .await
        .map_err(|_| ProviderFailure)?;
    if status != 200 {
        return Err(ProviderFailure);
    }
    let token = serde_json::from_slice::<TokenAnswer>(&body)
        .map_err(|_| ProviderFailure)?
        .access_token;
    let headers = [
        ("authorization", format!("Bearer {token}")),
        ("accept", "application/json".into()),
        ("user-agent", "panelator".into()),
    ];
    let get = |url: &str| {
        let http = http.clone();
        let url = url.to_string();
        let headers = headers.clone();
        async move {
            let (status, body) = http
                .send(Method::GET, &url, &headers, None)
                .await
                .map_err(|_| ProviderFailure)?;
            if status == 200 {
                serde_json::from_slice::<serde_json::Value>(&body).map_err(|_| ProviderFailure)
            } else {
                Err(ProviderFailure)
            }
        }
    };
    match provider {
        Provider::Google => {
            let info = get(&endpoints.user).await?;
            let subject = info
                .get("sub")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty());
            let subject = subject.ok_or(ProviderFailure)?.to_string();
            let vouched = info
                .get("email_verified")
                .and_then(serde_json::Value::as_bool)
                == Some(true);
            let email = info
                .get("email")
                .and_then(|v| v.as_str())
                .map(str::to_string);
            Ok(Person {
                subject,
                verified_email: email.filter(|_| vouched),
            })
        }
        Provider::Github => {
            let user = get(&endpoints.user).await?;
            let subject = user
                .get("id")
                .and_then(serde_json::Value::as_u64)
                .ok_or(ProviderFailure)?
                .to_string();
            let emails = get(&endpoints.emails).await?;
            let primary = emails.as_array().ok_or(ProviderFailure)?.iter().find(|e| {
                e.get("primary").and_then(serde_json::Value::as_bool) == Some(true)
                    && e.get("verified").and_then(serde_json::Value::as_bool) == Some(true)
            });
            Ok(Person {
                subject,
                verified_email: primary
                    .and_then(|e| e.get("email"))
                    .and_then(|v| v.as_str())
                    .map(str::to_string),
            })
        }
    }
}

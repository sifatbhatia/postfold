use crate::db::{now, Db};
use crate::error::{err, Result};
use crate::secrets;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::RngExt;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::Mutex;

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Resource {
    Mail,
    Api,
}

struct Provider {
    auth_url: &'static str,
    token_url: &'static str,
    initial_scope: &'static str,
    mail_scope: &'static str,
    api_scope: &'static str,
    loopback_host: &'static str,
    extra_auth: &'static [(&'static str, &'static str)],
}

fn provider(name: &str) -> Result<Provider> {
    match name {
        "google" => Ok(Provider {
            auth_url: "https://accounts.google.com/o/oauth2/v2/auth",
            token_url: "https://oauth2.googleapis.com/token",
            initial_scope: "https://mail.google.com/ openid email profile https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/tasks",
            mail_scope: "",
            api_scope: "",
            loopback_host: "127.0.0.1",
            extra_auth: &[("access_type", "offline"), ("prompt", "consent")],
        }),
        "microsoft" => Ok(Provider {
            auth_url: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
            token_url: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
            initial_scope: "offline_access openid email profile https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send https://graph.microsoft.com/Calendars.ReadWrite https://graph.microsoft.com/Tasks.ReadWrite",
            mail_scope: "offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send",
            api_scope: "offline_access https://graph.microsoft.com/Calendars.ReadWrite https://graph.microsoft.com/Tasks.ReadWrite",
            loopback_host: "localhost",
            extra_auth: &[("prompt", "select_account")],
        }),
        _ => err(format!("Unknown OAuth provider {name}")),
    }
}

#[derive(Deserialize)]
struct TokenResp {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: Option<i64>,
    id_token: Option<String>,
}

pub struct Authorized {
    pub email: String,
    pub name: String,
    pub refresh_token: String,
}

#[derive(Default)]
pub struct TokenCache(pub Mutex<HashMap<(String, Resource), (String, i64)>>);

/// The build-time client secret never touches the settings table or the webview.
fn embedded_secret(prov: &str) -> &'static str {
    match prov {
        "google" => option_env!("DM_GOOGLE_CLIENT_SECRET").unwrap_or(""),
        _ => "",
    }
}

pub fn client_creds(db: &Db, prov: &str) -> Result<(String, String)> {
    let id = db.get_setting(&format!("oauth.{prov}.client_id")).unwrap_or_default();
    if id.trim().is_empty() {
        return err(format!(
            "No {prov} OAuth client ID configured. Add one in Settings > Integrations."
        ));
    }
    let stored = db.get_setting(&format!("oauth.{prov}.client_secret")).unwrap_or_default();
    let secret = if stored.trim().is_empty() { embedded_secret(prov).to_string() } else { stored };
    Ok((id.trim().into(), secret.trim().into()))
}

fn jwt_claims(jwt: &str) -> serde_json::Value {
    jwt.split('.')
        .nth(1)
        .and_then(|p| URL_SAFE_NO_PAD.decode(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn rand_string(n: usize) -> String {
    let mut rng = rand::rng();
    let bytes: Vec<u8> = (0..n).map(|_| rng.random()).collect();
    URL_SAFE_NO_PAD.encode(bytes)
}

pub async fn authorize(
    app: &tauri::AppHandle,
    db: &Db,
    http: &reqwest::Client,
    prov: &str,
    login_hint: Option<&str>,
) -> Result<Authorized> {
    let p = provider(prov)?;
    let (client_id, client_secret) = client_creds(db, prov)?;
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let port = listener.local_addr()?.port();
    let redirect = format!("http://{}:{}", p.loopback_host, port);
    let verifier = rand_string(48);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let state = rand_string(16);

    let mut url = url::Url::parse(p.auth_url)?;
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("client_id", &client_id)
            .append_pair("response_type", "code")
            .append_pair("redirect_uri", &redirect)
            .append_pair("scope", p.initial_scope)
            .append_pair("state", &state)
            .append_pair("code_challenge", &challenge)
            .append_pair("code_challenge_method", "S256");
        for (k, v) in p.extra_auth {
            q.append_pair(k, v);
        }
        if let Some(h) = login_hint.filter(|h| !h.is_empty()) {
            q.append_pair("login_hint", h);
        }
    }
    tauri_plugin_opener::OpenerExt::opener(app).open_url(url.as_str(), None::<&str>)?;

    let code = tokio::time::timeout(std::time::Duration::from_secs(300), async {
        loop {
            let (mut sock, _) = listener.accept().await?;
            // Read until the request headers are complete; a single read() can return a partial request.
            let mut buf = Vec::with_capacity(4096);
            let mut chunk = [0u8; 2048];
            let read_result = tokio::time::timeout(std::time::Duration::from_secs(15), async {
                loop {
                    let n = sock.read(&mut chunk).await?;
                    if n == 0 {
                        break;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                    if buf.windows(4).any(|w| w == b"\r\n\r\n") || buf.len() > 16384 {
                        break;
                    }
                }
                Ok::<_, std::io::Error>(())
            })
            .await;
            if read_result.is_err() {
                continue;
            }
            let req = String::from_utf8_lossy(&buf).to_string();
            let path = req.lines().next().unwrap_or("").split_whitespace().nth(1).unwrap_or("/").to_string();
            let parsed = url::Url::parse(&format!("http://localhost{path}"))?;
            let q: HashMap<_, _> = parsed.query_pairs().into_owned().collect();
            let (status, body) = if q.get("state") == Some(&state) && q.contains_key("code") {
                ("200 OK", "<h2>Signed in.</h2><p>You can close this tab and return to DaddyMail.</p>")
            } else if q.contains_key("error") {
                ("400 Bad Request", "<h2>Sign-in failed.</h2><p>Return to DaddyMail for details.</p>")
            } else {
                ("404 Not Found", "")
            };
            let html = format!("<html><body style=\"font-family:system-ui;text-align:center;margin-top:20vh\">{body}</body></html>");
            let resp = format!(
                "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}",
                html.len()
            );
            let _ = sock.write_all(resp.as_bytes()).await;
            let _ = sock.shutdown().await;
            if let Some(e) = q.get("error") {
                return Err(crate::error::AppError(format!(
                    "{e}: {}",
                    q.get("error_description").cloned().unwrap_or_default()
                )));
            }
            if q.get("state") == Some(&state) {
                if let Some(c) = q.get("code") {
                    return Ok(c.clone());
                }
            }
        }
    })
    .await
    .map_err(|_| crate::error::AppError("Sign-in timed out".into()))??;

    let mut form = vec![
        ("client_id", client_id.clone()),
        ("grant_type", "authorization_code".into()),
        ("code", code),
        ("redirect_uri", redirect),
        ("code_verifier", verifier),
    ];
    if !client_secret.is_empty() {
        form.push(("client_secret", client_secret));
    }
    let tr = post_token(http, p.token_url, &form).await?;
    let claims = tr.id_token.as_deref().map(jwt_claims).unwrap_or_default();
    let email = claims["email"]
        .as_str()
        .or(claims["preferred_username"].as_str())
        .unwrap_or("")
        .to_string();
    let name = claims["name"].as_str().unwrap_or("").to_string();
    let refresh = tr.refresh_token.ok_or_else(|| crate::error::AppError("Provider returned no refresh token".into()))?;
    Ok(Authorized { email, name, refresh_token: refresh })
}

async fn post_token(http: &reqwest::Client, url: &str, form: &[(&str, String)]) -> Result<TokenResp> {
    // On mobile the app is usually backgrounded (browser in front) when the exchange starts,
    // and the network can be suspended until the user returns. Retry so the sign-in completes
    // instead of dying on the first interrupted connection.
    let mut last = crate::error::AppError("token exchange failed".into());
    for attempt in 0..6 {
        if attempt > 0 {
            tokio::time::sleep(std::time::Duration::from_secs(4)).await;
        }
        match http.post(url).form(form).send().await {
            Ok(r) => {
                let status = r.status();
                let text = r.text().await?;
                if !status.is_success() {
                    // A rejected exchange (bad code, bad client) will never succeed on retry.
                    return err(format!("Google/Microsoft rejected the sign-in ({status}): {text}"));
                }
                return Ok(serde_json::from_str(&text)?);
            }
            Err(e) => {
                last = crate::error::AppError(format!("Token exchange network error: {e}"));
            }
        }
    }
    Err(last)
}

pub async fn access_token(
    db: &Db,
    http: &reqwest::Client,
    cache: &TokenCache,
    account_id: &str,
    prov: &str,
    res: Resource,
) -> Result<String> {
    let key = (account_id.to_string(), res);
    if let Some((tok, exp)) = cache.0.lock().await.get(&key) {
        if *exp > now() + 60 {
            return Ok(tok.clone());
        }
    }
    let p = provider(prov)?;
    let (client_id, client_secret) = client_creds(db, prov)?;
    let refresh = secrets::get(account_id, "refresh").ok_or_else(|| {
        crate::error::AppError("Sign-in expired. Remove and re-add this account.".into())
    })?;
    let mut form = vec![
        ("client_id", client_id),
        ("grant_type", "refresh_token".into()),
        ("refresh_token", refresh),
    ];
    if !client_secret.is_empty() {
        form.push(("client_secret", client_secret));
    }
    let scope = match res {
        Resource::Mail => p.mail_scope,
        Resource::Api => p.api_scope,
    };
    if !scope.is_empty() {
        form.push(("scope", scope.into()));
    }
    let tr = post_token(http, p.token_url, &form).await?;
    if let Some(new_refresh) = &tr.refresh_token {
        let _ = secrets::set(account_id, "refresh", new_refresh);
    }
    let exp = now() + tr.expires_in.unwrap_or(3000);
    cache.0.lock().await.insert(key, (tr.access_token.clone(), exp));
    Ok(tr.access_token)
}

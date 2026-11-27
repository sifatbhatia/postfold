use crate::db::{now, Account};
use crate::error::{err, Result};
use crate::mail::{imap, sync};
use crate::secrets;
use crate::state::State;

type St<'a> = tauri::State<'a, State>;

const COLORS: [&str; 8] = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6", "#6366f1"];


use std::time::Duration;

fn set(a: &mut Account, ih: &str, sh: &str, sp: u16, ss: &str) {
    a.imap_host = ih.into();
    a.smtp_host = sh.into();
    a.smtp_port = sp;
    a.smtp_security = ss.into();
}

fn base_account(email: &str) -> Account {
    Account { email: email.into(), username: email.into(), imap_port: 993, imap_security: "ssl".into(), smtp_port: 465, smtp_security: "ssl".into(), auth: "password".into(), ..Default::default() }
}

/// Providers whose settings are known for certain. `host_domain` is where the mail is hosted (the address domain or an MX target).
fn known(email: &str, host_domain: &str) -> Option<Account> {
    let mut a = base_account(email);
    match host_domain {
        "gmail.com" | "googlemail.com" => {
            set(&mut a, "imap.gmail.com", "smtp.gmail.com", 465, "ssl");
            a.oauth_provider = "google".into();
        }
        "outlook.com" | "hotmail.com" | "live.com" | "msn.com" | "outlook.co.uk" | "hotmail.co.uk" | "office365.com" => {
            set(&mut a, "outlook.office365.com", "smtp.office365.com", 587, "starttls");
            a.oauth_provider = "microsoft".into();
        }
        "icloud.com" | "me.com" | "mac.com" => set(&mut a, "imap.mail.me.com", "smtp.mail.me.com", 587, "starttls"),
        "yahoo.com" | "ymail.com" | "yahoo.co.uk" | "rocketmail.com" => set(&mut a, "imap.mail.yahoo.com", "smtp.mail.yahoo.com", 465, "ssl"),
        "fastmail.com" | "fastmail.fm" => set(&mut a, "imap.fastmail.com", "smtp.fastmail.com", 465, "ssl"),
        "aol.com" => set(&mut a, "imap.aol.com", "smtp.aol.com", 465, "ssl"),
        "zoho.com" => set(&mut a, "imap.zoho.com", "smtp.zoho.com", 465, "ssl"),
        "zoho.eu" => set(&mut a, "imap.zoho.eu", "smtp.zoho.eu", 465, "ssl"),
        "yandex.com" | "yandex.ru" => set(&mut a, "imap.yandex.com", "smtp.yandex.com", 465, "ssl"),
        "mail.com" => set(&mut a, "imap.mail.com", "smtp.mail.com", 587, "starttls"),
        "gmx.com" | "gmx.net" => set(&mut a, "imap.gmx.com", "mail.gmx.com", 465, "ssl"),
        "secureserver.net" => set(&mut a, "imap.secureserver.net", "smtpout.secureserver.net", 465, "ssl"),
        "ik.me" | "infomaniak.com" | "infomaniak.ch" | "ik.me." => set(&mut a, "mail.infomaniak.com", "mail.infomaniak.com", 465, "ssl"),
        "mailbox.org" => set(&mut a, "imap.mailbox.org", "smtp.mailbox.org", 465, "ssl"),
        "posteo.de" | "posteo.net" => set(&mut a, "posteo.de", "posteo.de", 465, "ssl"),
        "ionos.com" | "ionos.de" | "online.de" | "1und1.de" => set(&mut a, "imap.ionos.com", "smtp.ionos.com", 465, "ssl"),
        "strato.de" => set(&mut a, "imap.strato.de", "smtp.strato.de", 465, "ssl"),
        "ovh.net" | "ovh.com" => set(&mut a, "ssl0.ovh.net", "ssl0.ovh.net", 465, "ssl"),
        "runbox.com" => set(&mut a, "mailserver.runbox.com", "mailserver.runbox.com", 465, "ssl"),
        "hey.com" => set(&mut a, "imap.hey.com", "smtp.hey.com", 465, "ssl"),
        "disroot.org" => set(&mut a, "disroot.org", "disroot.org", 465, "ssl"),
        "tutanota.com" | "tuta.com" | "tutanota.de" | "tuta.io" => set(&mut a, "127.0.0.1", "127.0.0.1", 1025, "starttls"),
        "proton.me" | "protonmail.com" | "pm.me" => {
            set(&mut a, "127.0.0.1", "127.0.0.1", 1025, "starttls");
            a.imap_port = 1143;
            a.imap_security = "starttls".into();
        }
        _ => return None,
    }
    Some(a)
}

fn mx_provider(mx: &str) -> Option<&'static str> {
    let m = mx.trim_end_matches('.').to_lowercase();
    let ends = |s: &str| m == s || m.ends_with(&format!(".{s}"));
    if ends("google.com") || ends("googlemail.com") {
        Some("gmail.com")
    } else if ends("outlook.com") || ends("protection.outlook.com") {
        Some("outlook.com")
    } else if ends("messagingengine.com") {
        Some("fastmail.com")
    } else if ends("icloud.com") || ends("me.com") {
        Some("icloud.com")
    } else if ends("zoho.com") {
        Some("zoho.com")
    } else if ends("zoho.eu") {
        Some("zoho.eu")
    } else if ends("yahoodns.net") {
        Some("yahoo.com")
    } else if ends("secureserver.net") {
        Some("secureserver.net")
    } else if ends("yandex.net") || ends("yandex.ru") {
        Some("yandex.com")
    } else {
        None
    }
}

fn base_domain(host: &str) -> String {
    let labels: Vec<&str> = host.trim_end_matches('.').split('.').collect();
    let n = labels.len();
    if n <= 2 {
        return labels.join(".");
    }
    let second_level = ["co", "com", "org", "net", "ac", "gov", "edu"];
    let take = if labels[n - 1].len() == 2 && second_level.contains(&labels[n - 2]) { 3 } else { 2 };
    labels[n - take..].join(".")
}

fn tag<'a>(xml: &'a str, name: &str) -> Option<&'a str> {
    let s = xml.find(&format!("<{name}>"))? + name.len() + 2;
    let e = xml[s..].find(&format!("</{name}>"))? + s;
    Some(xml[s..e].trim())
}

fn sec(s: &str) -> &'static str {
    if s.eq_ignore_ascii_case("STARTTLS") {
        "starttls"
    } else {
        "ssl"
    }
}

/// Mozilla autoconfig XML (provider-hosted or Thunderbird's ISP database). Returns true when IMAP settings were applied.
async fn apply_autoconfig(st: &State, a: &mut Account, url: &str, domain: &str) -> bool {
    let Ok(r) = st.http.get(url).timeout(Duration::from_secs(6)).send().await else { return false };
    if !r.status().is_success() {
        return false;
    }
    let Ok(xml) = r.text().await else { return false };
    let local = a.email.split('@').next().unwrap_or("").to_string();
    let fill = |s: &str| s.replace("%EMAILDOMAIN%", domain).replace("%EMAILADDRESS%", &a.email).replace("%EMAILLOCALPART%", &local);
    let section = |kind: &str| -> Option<String> {
        let s = xml.find(&format!("<{kind}Server type=\"{}\"", if kind == "incoming" { "imap" } else { "smtp" }))?;
        let e = xml[s..].find(&format!("</{kind}Server>"))? + s;
        Some(xml[s..e].to_string())
    };
    let Some(i) = section("incoming") else { return false };
    let (Some(h), Some(p)) = (tag(&i, "hostname"), tag(&i, "port").and_then(|p| p.parse::<u16>().ok())) else { return false };
    a.imap_host = fill(h);
    a.imap_port = p;
    a.imap_security = sec(tag(&i, "socketType").unwrap_or("SSL")).into();
    if let Some(u) = tag(&i, "username") {
        a.username = fill(u);
    }
    if let Some(o) = section("outgoing") {
        if let (Some(h), Some(p)) = (tag(&o, "hostname"), tag(&o, "port").and_then(|p| p.parse::<u16>().ok())) {
            a.smtp_host = fill(h);
            a.smtp_port = p;
            a.smtp_security = sec(tag(&o, "socketType").unwrap_or("SSL")).into();
        }
    }
    true
}

/// DNS over HTTPS (Cloudflare JSON API) so no resolver dependency is needed.
async fn doh(st: &State, name: &str, typ: &str) -> Vec<String> {
    let url = format!("https://cloudflare-dns.com/dns-query?name={}&type={typ}", urlencoding::encode(name));
    let Ok(r) = st.http.get(url).header("accept", "application/dns-json").timeout(Duration::from_secs(6)).send().await else { return vec![] };
    let Ok(v) = r.json::<serde_json::Value>().await else { return vec![] };
    v["Answer"].as_array().map(|a| a.iter().filter_map(|x| x["data"].as_str().map(String::from)).collect()).unwrap_or_default()
}

async fn mx_hosts(st: &State, domain: &str) -> Vec<String> {
    let mut mx: Vec<(u32, String)> = doh(st, domain, "MX")
        .await
        .into_iter()
        .filter_map(|d| {
            let mut it = d.split_whitespace();
            Some((it.next()?.parse().ok()?, it.next()?.trim_end_matches('.').to_lowercase()))
        })
        .collect();
    mx.sort();
    mx.into_iter().map(|m| m.1).collect()
}

/// RFC 6186 SRV records.
async fn apply_srv(st: &State, a: &mut Account, domain: &str) -> bool {
    let pick = |recs: Vec<String>| -> Option<(String, u16)> {
        let mut v: Vec<(u32, String, u16)> = recs
            .into_iter()
            .filter_map(|d| {
                let p: Vec<&str> = d.split_whitespace().collect();
                let target = p.get(3)?.trim_end_matches('.').to_string();
                (p.len() >= 4 && target != "").then(|| (p[0].parse().unwrap_or(99), target, p[2].parse().unwrap_or(0)))
            })
            .collect();
        v.sort();
        v.into_iter().next().map(|x| (x.1, x.2))
    };
    let Some((h, p)) = pick(doh(st, &format!("_imaps._tcp.{domain}"), "SRV").await) else { return false };
    a.imap_host = h;
    a.imap_port = p;
    a.imap_security = "ssl".into();
    if let Some((h, p)) = pick(doh(st, &format!("_submissions._tcp.{domain}"), "SRV").await) {
        a.smtp_host = h;
        a.smtp_port = p;
        a.smtp_security = "ssl".into();
    } else if let Some((h, p)) = pick(doh(st, &format!("_submission._tcp.{domain}"), "SRV").await) {
        a.smtp_host = h;
        a.smtp_port = p;
        a.smtp_security = "starttls".into();
    }
    true
}

async fn reachable(host: &str, port: u16) -> bool {
    matches!(tokio::time::timeout(Duration::from_millis(2500), tokio::net::TcpStream::connect((host, port))).await, Ok(Ok(_)))
}

/// Last resort: probe conventional hostnames in parallel.
async fn probe_hosts(a: &mut Account, domain: &str) -> bool {
    let imap_c = [format!("imap.{domain}"), format!("mail.{domain}"), domain.to_string()];
    let smtp_c = [format!("smtp.{domain}"), format!("mail.{domain}"), domain.to_string()];
    let imap = futures::future::join_all(imap_c.iter().map(|h| reachable(h, 993)));
    let smtp_ssl = futures::future::join_all(smtp_c.iter().map(|h| reachable(h, 465)));
    let smtp_tls = futures::future::join_all(smtp_c.iter().map(|h| reachable(h, 587)));
    let (imap, smtp_ssl, smtp_tls) = futures::join!(imap, smtp_ssl, smtp_tls);
    let mut found = false;
    if let Some(i) = imap.iter().position(|ok| *ok) {
        a.imap_host = imap_c[i].clone();
        a.imap_port = 993;
        a.imap_security = "ssl".into();
        found = true;
    }
    if let Some(i) = smtp_ssl.iter().position(|ok| *ok) {
        (a.smtp_host, a.smtp_port, a.smtp_security) = (smtp_c[i].clone(), 465, "ssl".into());
    } else if let Some(i) = smtp_tls.iter().position(|ok| *ok) {
        (a.smtp_host, a.smtp_port, a.smtp_security) = (smtp_c[i].clone(), 587, "starttls".into());
    }
    found
}
#[tauri::command]
pub async fn autodiscover(st: St<'_>, email: String) -> Result<Account> {
    let email = email.trim().to_string();
    if !email.contains('@') {
        return err("Enter a valid email address");
    }
    let domain = email.rsplit('@').next().unwrap_or("").to_lowercase();
    let name = email.split('@').next().unwrap_or("").replace(['.', '_'], " ");
    if let Some(mut a) = known(&email, &domain) {
        a.name = name;
        return Ok(a);
    }
    let mut guess = base_account(&email);
    set(&mut guess, &format!("imap.{domain}"), &format!("smtp.{domain}"), 465, "ssl");
    guess.name = name.clone();
    // Never leave the user staring at a spinner: after 12 s fall back to the conventional guess, which they can edit.
    match tokio::time::timeout(Duration::from_secs(12), discover_remote(&st, guess.clone(), &email, &domain)).await {
        Ok(mut a) => {
            a.name = name;
            Ok(a)
        }
        Err(_) => Ok(guess),
    }
}

async fn discover_remote(st: &State, mut a: Account, email: &str, domain: &str) -> Account {
    let (email, domain) = (email.to_string(), domain.to_string());
    let st = st;
    let q = urlencoding::encode(&email).into_owned();
    let urls = [
        format!("https://autoconfig.{domain}/mail/config-v1.1.xml?emailaddress={q}"),
        format!("https://{domain}/.well-known/autoconfig/mail/config-v1.1.xml?emailaddress={q}"),
        format!("https://autoconfig.thunderbird.net/v1.1/{domain}"),
    ];
    let mut found = false;
    for u in &urls {
        if apply_autoconfig(st, &mut a, u, &domain).await {
            found = true;
            break;
        }
    }
    if !found {
        // Custom domains hosted by a big provider (Workspace, Microsoft 365, Fastmail, ...) are recognised through their MX records.
        for mx in mx_hosts(st, &domain).await.into_iter().take(3) {
            if let Some(host_domain) = mx_provider(&mx) {
                if let Some(k) = known(&email, host_domain) {
                    a = k;
                    found = true;
                    break;
                }
            } else {
                let b = base_domain(&mx);
                if b != domain && apply_autoconfig(st, &mut a, &format!("https://autoconfig.thunderbird.net/v1.1/{b}"), &b).await {
                    found = true;
                    break;
                }
            }
        }
    }
    if !found {
        found = apply_srv(st, &mut a, &domain).await;
    }
    if !found {
        probe_hosts(&mut a, &domain).await;
    }
    a
}

#[tauri::command]
pub fn list_accounts(st: St<'_>) -> Result<Vec<Account>> {
    st.db.accounts()
}

async fn finish_add(st: &State, mut a: Account) -> Result<Account> {
    if a.id.is_empty() {
        a.id = uuid::Uuid::new_v4().to_string();
    }
    if a.color.is_empty() {
        a.color = COLORS[st.db.accounts()?.len() % COLORS.len()].into();
    }
    a.position = now();
    st.db.save_account(&a)?;
    sync::spawn_watcher(st, &a.id);
    Ok(a)
}

#[tauri::command]
pub async fn add_account(st: St<'_>, account: Account, password: String) -> Result<Account> {
    crate::guard::validate_account(&account)?;
    let mut a = account;
    a.auth = "password".into();
    a.id = uuid::Uuid::new_v4().to_string();
    if a.username.is_empty() {
        a.username = a.email.clone();
    }
    let sess = imap::connect(&a, &crate::state::Cred::Password(password.clone())).await;
    let mut sess = sess?;
    let _ = sess.logout().await;
    secrets::set(&a.id, "password", &password)?;
    finish_add(&st, a).await
}

#[tauri::command]
pub async fn oauth_add_account(st: St<'_>, app: tauri::AppHandle, provider: String, hint: Option<String>) -> Result<Account> {
    let auth = crate::oauth::authorize(&app, &st.db, &st.http, &provider, hint.as_deref()).await?;
    if auth.email.is_empty() {
        return err("The provider did not return an email address");
    }
    let mut a = base_account(&auth.email);
    a.auth = "oauth".into();
    a.oauth_provider = provider.clone();
    if provider == "google" {
        a.imap_host = "imap.gmail.com".into();
        a.smtp_host = "smtp.gmail.com".into();
        a.smtp_port = 465;
        a.smtp_security = "ssl".into();
    } else {
        a.imap_host = "outlook.office365.com".into();
        a.smtp_host = "smtp.office365.com".into();
        a.smtp_port = 587;
        a.smtp_security = "starttls".into();
    }
    a.imap_port = 993;
    a.imap_security = "ssl".into();
    a.name = if auth.name.is_empty() { auth.email.split('@').next().unwrap_or("").to_string() } else { auth.name };
    a.id = uuid::Uuid::new_v4().to_string();
    secrets::set(&a.id, "refresh", &auth.refresh_token)?;
    let a = finish_add(&st, a).await?;
    let st2 = st.inner().clone();
    let id = a.id.clone();
    tokio::spawn(async move {
        let _ = super::cal::sync_calendars(&st2, &id).await;
        let _ = super::cal::sync_tasks(&st2, &id).await;
    });
    Ok(a)
}

#[tauri::command]
pub async fn update_account(st: St<'_>, account: Account, password: Option<String>) -> Result<Account> {
    crate::guard::validate_account(&account)?;
    if let Some(pw) = password.filter(|p| !p.is_empty()) {
        secrets::set(&account.id, "password", &pw)?;
    }
    st.db.save_account(&account)?;
    st.drop_session(&account.id).await;
    sync::spawn_watcher(&st, &account.id);
    Ok(account)
}

#[tauri::command]
pub async fn remove_account(st: St<'_>, id: String) -> Result<()> {
    sync::stop_watcher(&st, &id);
    st.drop_session(&id).await;
    secrets::delete(&id, "password");
    secrets::delete(&id, "refresh");
    st.db.delete_account(&id)
}

#[tauri::command]
pub async fn sync_account(st: St<'_>, id: String, full: Option<bool>) -> Result<()> {
    sync::sync_account(&st, &id, full.unwrap_or(true)).await
}

#[tauri::command]
pub async fn sync_all(st: St<'_>) -> Result<()> {
    for a in st.db.accounts()? {
        if let Err(e) = sync::sync_account(&st, &a.id, true).await {
            st.emit("sync-error", format!("{}: {}", a.email, e.0));
        }
    }
    Ok(())
}

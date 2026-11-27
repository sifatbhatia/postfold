use crate::error::{err, Result};
use crate::mail::rules::{self, TagRule};
use crate::state::State;
use rusqlite::params;
use serde_json::{json, Value};
use std::collections::HashMap;

type St<'a> = tauri::State<'a, State>;

/// Shown to the webview instead of stored secrets; sending it back unchanged means "keep the stored value".
const MASK: &str = "********";
const SECRET_KEYS: [&str; 3] = ["ai.api_key", "oauth.google.client_secret", "oauth.microsoft.client_secret"];
const WRITABLE: [&str; 16] = [
    "theme", "material", "zoom", "notifications", "reminders", "onboarded", "m3.seed", "images.always", "images.allowed", "mail.tabs", "ai.base_url", "ai.api_key", "ai.model",
    "oauth.google.client_id", "oauth.google.client_secret", "oauth.microsoft.client_id",
];

#[tauri::command]
pub fn get_settings(st: St<'_>) -> Result<HashMap<String, String>> {
    let mut m = st.db.with(|c| {
        let mut q = c.prepare("SELECT key, value FROM settings")?;
        let v = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<HashMap<String, String>>>();
        v
    })?;
    for k in SECRET_KEYS {
        if let Some(v) = m.get_mut(k) {
            if !v.is_empty() {
                *v = MASK.into();
            }
        }
    }
    Ok(m)
}

#[tauri::command]
pub fn set_setting(st: St<'_>, key: String, value: String) -> Result<()> {
    if !WRITABLE.contains(&key.as_str()) {
        return err(format!("Unknown setting \"{key}\"."));
    }
    if value.len() > 200_000 {
        return err("Setting value is too large.");
    }
    if SECRET_KEYS.contains(&key.as_str()) && value == MASK {
        return Ok(());
    }
    if key == "ai.base_url" {
        let norm = |s: &str| s.trim().trim_end_matches('/').to_lowercase();
        let old = st.db.get_setting("ai.base_url").unwrap_or_default();
        if norm(&old) != norm(&value) {
            // A different endpoint must never receive the previously stored key.
            st.db.set_setting("ai.api_key", "")?;
        }
    }
    st.db.set_setting(&key, &value)
}

#[tauri::command]
pub fn get_tags(st: St<'_>) -> Result<Vec<TagRule>> {
    Ok(rules::load_tags(&st.db))
}

#[tauri::command]
pub fn set_tags(st: St<'_>, tags: Vec<TagRule>) -> Result<()> {
    st.db.set_setting("tags", &serde_json::to_string(&tags)?)?;
    let rows: Vec<(String, String, String, String, bool, bool)> = st.db.with(|c| {
        let mut q = c.prepare("SELECT id, from_addr, subject, body_text, answered, list_unsub<>'' FROM messages WHERE classified<2")?;
        let v = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))?.collect::<rusqlite::Result<Vec<_>>>();
        v
    })?;
    st.db.with(|c| {
        let tx = c.unchecked_transaction()?;
        for (id, from, subj, body, answered, unsub) in rows {
            let cls = rules::classify(&tags, &from, &subj, &body, unsub, answered);
            tx.execute("UPDATE messages SET tag=?2, action=?3 WHERE id=?1", params![id, cls.tag, cls.action])?;
        }
        tx.commit()
    })?;
    st.emit("mail-changed", crate::mail::sync::Changed { account_id: String::new() });
    Ok(())
}

async fn chat(st: &State, system: &str, user: &str) -> Result<String> {
    let base = st.db.get_setting("ai.base_url").filter(|s| !s.trim().is_empty()).unwrap_or_else(|| "https://api.openai.com/v1".into());
    let key = st.db.get_setting("ai.api_key").unwrap_or_default();
    let model = st.db.get_setting("ai.model").filter(|s| !s.trim().is_empty()).unwrap_or_else(|| "gpt-4o-mini".into());
    if key.trim().is_empty() && base.contains("openai.com") {
        return err("Add an AI API key in Settings > AI first.");
    }
    let mut r = st.http.post(format!("{}/chat/completions", base.trim_end_matches('/'))).timeout(std::time::Duration::from_secs(90));
    if !key.trim().is_empty() {
        r = r.bearer_auth(key.trim());
    }
    let resp = r
        .json(&json!({"model": model, "temperature": 0.2, "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}))
        .send()
        .await?;
    let status = resp.status();
    let text = resp.text().await?;
    if !status.is_success() {
        return err(format!("AI error {status}: {}", text.chars().take(300).collect::<String>()));
    }
    let v: Value = serde_json::from_str(&text)?;
    Ok(v["choices"][0]["message"]["content"].as_str().unwrap_or("").trim().to_string())
}

fn thread_text(st: &State, account_id: &str, thread_id: &str) -> Result<String> {
    st.db.with(|c| {
        let mut q = c.prepare("SELECT from_name, from_addr, date, subject, body_text FROM messages WHERE account_id=?1 AND thread_id=?2 ORDER BY date ASC")?;
        let rows = q
            .query_map(params![account_id, thread_id], |r| {
                Ok(format!("From: {} <{}>\nSubject: {}\n\n{}", r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?.chars().take(3000).collect::<String>()))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows.join("\n\n---\n\n").chars().take(12000).collect())
    })
}

#[tauri::command]
pub async fn ai_summarize(st: St<'_>, account_id: String, thread_id: String) -> Result<String> {
    let t = thread_text(&st, &account_id, &thread_id)?;
    chat(&st, "Summarize this email thread in at most 4 short bullet points. State any decisions, asks and deadlines. No preamble.", &t).await
}

#[tauri::command]
pub async fn ai_draft_reply(st: St<'_>, account_id: String, thread_id: String, instruction: String, me: String) -> Result<String> {
    let t = thread_text(&st, &account_id, &thread_id)?;
    chat(
        &st,
        &format!("You write email replies on behalf of {me}. Write only the body of the reply, plain text, concise and natural, no subject line and no signature."),
        &format!("Thread:\n{t}\n\nInstruction for the reply: {}", if instruction.trim().is_empty() { "Write an appropriate reply." } else { &instruction }),
    )
    .await
}

#[tauri::command]
pub async fn ai_rewrite(st: St<'_>, text: String, instruction: String) -> Result<String> {
    chat(&st, "You edit emails. Return only the rewritten text, nothing else.", &format!("Instruction: {instruction}\n\nText:\n{text}")).await
}

#[tauri::command]
pub async fn ai_enrich(st: St<'_>, limit: Option<i64>) -> Result<usize> {
    let tags = rules::load_tags(&st.db);
    let names: Vec<String> = tags.iter().map(|t| t.name.clone()).collect();
    let rows: Vec<(String, String, String, String)> = st.db.with(|c| {
        let mut q = c.prepare(
            "SELECT m.id, m.from_addr || ' ' || m.from_name, m.subject, substr(m.body_text,1,1500) FROM messages m
             WHERE m.classified<2 AND m.answered=0 AND EXISTS (SELECT 1 FROM folders f WHERE f.account_id=m.account_id AND f.path=m.folder AND f.role='inbox')
             ORDER BY m.date DESC LIMIT ?1",
        )?;
        let v = q.query_map([limit.unwrap_or(20)], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?.collect::<rusqlite::Result<Vec<_>>>();
        v
    })?;
    let system = format!(
        "You triage email. Reply with JSON only: {{\"tag\": one of {names:?} or \"\", \"action\": a short imperative next step for the recipient (max 6 words, like \"Send the W-9\") or \"\" if nothing is needed (newsletters, receipts, FYI)}}."
    );
    let mut n = 0;
    for (id, from, subject, body) in rows {
        let out = match chat(&st, &system, &format!("From: {from}\nSubject: {subject}\n\n{body}")).await {
            Ok(o) => o,
            Err(e) => {
                if n == 0 {
                    return Err(e);
                }
                break;
            }
        };
        let (s, e) = (out.find('{'), out.rfind('}'));
        let Some(v) = s.zip(e).and_then(|(s, e)| serde_json::from_str::<Value>(&out[s..=e]).ok()) else { continue };
        let tag = v["tag"].as_str().unwrap_or("").to_string();
        let action = v["action"].as_str().unwrap_or("").chars().take(60).collect::<String>();
        let tag = if names.contains(&tag) { tag } else { String::new() };
        st.db.with(|c| c.execute("UPDATE messages SET tag=CASE WHEN ?2<>'' THEN ?2 ELSE tag END, action=?3, classified=2 WHERE id=?1", params![id, tag, action]).map(|_| ()))?;
        n += 1;
    }
    st.emit("mail-changed", crate::mail::sync::Changed { account_id: String::new() });
    Ok(n)
}

#[tauri::command]
pub fn open_path(st: St<'_>, path: String) -> Result<()> {
    if !st.may_open(&path) {
        return err("That file was not opened or saved by DaddyMail.");
    }
    #[cfg(windows)]
    std::process::Command::new("explorer").arg(&path).spawn()?;
    #[cfg(target_os = "macos")]
    std::process::Command::new("open").arg(&path).spawn()?;
    #[cfg(all(unix, not(target_os = "macos"), not(target_os = "android"), not(target_os = "ios")))]
    std::process::Command::new("xdg-open").arg(&path).spawn()?;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let _ = path;
    Ok(())
}

#[tauri::command]
pub fn reveal_path(st: St<'_>, path: String) -> Result<()> {
    if !st.may_open(&path) {
        return err("That file was not opened or saved by DaddyMail.");
    }
    #[cfg(windows)]
    std::process::Command::new("explorer").arg(format!("/select,{path}")).spawn()?;
    #[cfg(target_os = "macos")]
    std::process::Command::new("open").arg("-R").arg(&path).spawn()?;
    #[cfg(all(unix, not(target_os = "macos"), not(target_os = "android"), not(target_os = "ios")))]
    std::process::Command::new("xdg-open").arg(std::path::Path::new(&path).parent().unwrap_or(std::path::Path::new("."))).spawn()?;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let _ = path;
    Ok(())
}

/// macOS 26+: real Liquid Glass behind the window. Returns false where unsupported so the caller falls back to vibrancy.
#[tauri::command]
pub fn apply_native_glass(window: tauri::WebviewWindow, enabled: bool) -> bool {
    #[cfg(target_os = "macos")]
    {
        use tauri_plugin_liquid_glass::{GlassMaterialVariant, LiquidGlassConfig, LiquidGlassExt};
        let glass = window.liquid_glass();
        if !glass.is_supported() {
            return false;
        }
        glass.set_effect(&window, LiquidGlassConfig { enabled, variant: GlassMaterialVariant::Sidebar, ..Default::default() }).is_ok()
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, enabled);
        false
    }
}

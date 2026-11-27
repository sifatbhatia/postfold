use super::imap::{self, NewMail};
use crate::db::now;
use crate::error::Result;
use crate::state::State;
use async_imap::extensions::idle::IdleResponse;
use std::time::Duration;
use tauri_plugin_notification::NotificationExt;

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Changed {
    pub account_id: String,
}

pub async fn sync_account(st: &State, acct: &str, full: bool) -> Result<()> {
    let db = st.clone();
    let acct_s = acct.to_string();
    let (new_inbox, inbox_path) = st
        .with_imap(&format!("{acct}#bg"), move |s| {
            Box::pin(async move {
                imap::sync_folders(s, &db.db, &acct_s).await?;
                let folders: Vec<(String, String, bool)> = db.db.with(|c| {
                    let mut q = c.prepare("SELECT path, role, selectable FROM folders WHERE account_id=?1")?;
                    let v = q.query_map([&acct_s], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<Vec<_>>>();
                    v
                })?;
                let mut inbox_new: Vec<NewMail> = vec![];
                let mut inbox_path = String::new();
                if let Some((p, _, _)) = folders.iter().find(|(_, r, _)| r == "inbox") {
                    inbox_path = p.clone();
                    inbox_new = imap::sync_folder(s, &db.db, &acct_s, p, 300).await?.new_unread;
                    db.emit("mail-changed", Changed { account_id: acct_s.clone() });
                }
                if full {
                    for (p, role, sel) in &folders {
                        if !*sel || role == "inbox" || role == "all" || role == "flagged" {
                            continue;
                        }
                        let limit = if role == "junk" || role == "trash" { 50 } else { 150 };
                        if let Err(e) = imap::sync_folder(s, &db.db, &acct_s, p, limit).await {
                            eprintln!("sync {p} failed: {}", e.0);
                        }
                    }
                    db.emit("mail-changed", Changed { account_id: acct_s.clone() });
                }
                Ok((inbox_new, inbox_path))
            })
        })
        .await?;
    let _ = inbox_path;
    notify(st, acct, &new_inbox);
    Ok(())
}

pub async fn sync_one_folder(st: &State, acct: &str, folder: &str) -> Result<()> {
    let db = st.clone();
    let (a, f) = (acct.to_string(), folder.to_string());
    let res = st.with_imap(&format!("{acct}#bg"), move |s| Box::pin(async move { imap::sync_folder(s, &db.db, &a, &f, 150).await })).await?;
    if folder.eq_ignore_ascii_case("inbox") {
        notify(st, acct, &res.new_unread);
    }
    st.emit("mail-changed", Changed { account_id: acct.to_string() });
    Ok(())
}

fn notify(st: &State, acct: &str, new: &[NewMail]) {
    let new: Vec<&NewMail> = new.iter().filter(|n| !n.id.is_empty()).collect();
    if new.is_empty() || st.db.get_setting("notifications").as_deref() == Some("false") {
        return;
    }
    let account = st.account(acct).map(|a| a.email).unwrap_or_default();
    if new.len() == 1 {
        let n = new[0];
        let _ = st.app.notification().builder().title(&n.from).body(format!("{}\n{}", n.subject, n.snippet)).show();
    } else {
        let _ = st.app.notification().builder().title(format!("{} new messages", new.len())).body(account).show();
    }
}

pub fn spawn_watcher(st: &State, acct: &str) {
    let mut w = st.watchers.lock().unwrap();
    if let Some(h) = w.remove(acct) {
        h.abort();
    }
    let (st2, id) = (st.clone(), acct.to_string());
    w.insert(
        acct.to_string(),
        tokio::spawn(async move {
            let mut backoff = 5u64;
            let mut first = true;
            loop {
                if first {
                    first = false;
                    if let Err(e) = sync_account(&st2, &id, true).await {
                        st2.emit("sync-error", format!("{id}: {}", e.0));
                    }
                }
                match watch_once(&st2, &id).await {
                    Ok(()) => backoff = 5,
                    Err(e) => {
                        eprintln!("[idle {id}] watcher error: {}", e.0);
                        st2.emit("sync-error", format!("{id}: {}", e.0));
                        tokio::time::sleep(Duration::from_secs(backoff)).await;
                        backoff = (backoff * 2).min(300);
                    }
                }
            }
        }),
    );
}

pub fn stop_watcher(st: &State, acct: &str) {
    if let Some(h) = st.watchers.lock().unwrap().remove(acct) {
        h.abort();
    }
}

async fn watch_once(st: &State, id: &str) -> Result<()> {
    let a = st.account(id)?;
    let cred = st.credentials(&a).await?;
    let mut sess = imap::connect(&a, &cred).await?;
    let can_idle = sess.capabilities().await?.has_str("IDLE");
    sess.select("INBOX").await?;
    let mut last_next = sess.status("INBOX", "(UIDNEXT)").await?.uid_next;
    let mut ticks = 0u32;
    loop {
        if can_idle {
            let mut h = sess.idle();
            h.init().await?;
            let (fut, stop) = h.wait_with_timeout(Duration::from_secs(120));
            let r = fut.await?;
            drop(stop);
            sess = h.done().await?;
            if let IdleResponse::ManualInterrupt = r {
                return Ok(());
            }
        } else {
            tokio::time::sleep(Duration::from_secs(45)).await;
            sess.noop().await?;
        }
        // UIDNEXT is the source of truth: it also catches servers whose IDLE notifications are unreliable.
        let next = sess.status("INBOX", "(UIDNEXT)").await?.uid_next;
        if next != last_next {
            last_next = next;
            sync_one_folder(st, id, "INBOX").await?;
        }
        ticks += 1;
        if ticks % 3 == 0 {
            sync_account(st, id, true).await?;
        }
        if a.auth == "oauth" && ticks % 25 == 0 {
            return Ok(());
        }
    }
}

pub fn spawn_ticker(st: &State) {
    let st = st.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(30)).await;
            let n = st
                .db
                .with(|c| c.execute("UPDATE messages SET snoozed_until=0 WHERE snoozed_until>0 AND snoozed_until<=?1", [now()]))
                .unwrap_or(0);
            if n > 0 {
                st.emit("mail-changed", Changed { account_id: String::new() });
            }
        }
    });
}

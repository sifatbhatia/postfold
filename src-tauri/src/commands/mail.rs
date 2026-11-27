use crate::db::now;
use crate::error::{err, Result};
use crate::mail::imap::{self, parse_msg_id, FolderRow};
use crate::mail::parse::{self, Addr};
use crate::mail::smtp::{self, Outgoing};
use crate::mail::sync;
use crate::state::State;
use rusqlite::params;
use rusqlite::types::Value;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

type St<'a> = tauri::State<'a, State>;

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ListQuery {
    pub account_id: Option<String>,
    pub folder: Option<String>,
    pub role: Option<String>,
    pub view: String,
    pub tag: Option<String>,
    pub search: Option<String>,
    pub limit: i64,
    pub offset: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadRow {
    pub id: String,
    pub account_id: String,
    pub folder: String,
    pub thread_id: String,
    pub subject: String,
    pub snippet: String,
    pub from_name: String,
    pub from_addr: String,
    pub to: Vec<Addr>,
    pub date: i64,
    pub count: i64,
    pub unread_count: i64,
    pub flagged: bool,
    pub answered: bool,
    pub has_attach: bool,
    pub tag: String,
    pub action: String,
    pub snoozed_until: i64,
    pub draft: bool,
    pub ids: Vec<String>,
}

fn scope(q: &ListQuery, p: &mut Vec<Value>) -> String {
    let mut w: Vec<String> = vec![];
    if let Some(a) = &q.account_id {
        w.push("m.account_id=?".into());
        p.push(Value::Text(a.clone()));
    }
    let role = q.role.as_deref().unwrap_or("");
    if role != "drafts" && q.folder.is_none() {
        w.push("m.draft=0".into());
    }
    if role == "snoozed" {
        w.push("m.snoozed_until>0".into());
    } else {
        w.push("m.snoozed_until=0".into());
    }
    if let Some(f) = &q.folder {
        w.push("m.folder=?".into());
        p.push(Value::Text(f.clone()));
    } else if role == "starred" {
        w.push("m.flagged=1 AND NOT EXISTS (SELECT 1 FROM folders f WHERE f.account_id=m.account_id AND f.path=m.folder AND f.role IN ('trash','junk'))".into());
    } else if role == "snoozed" || role == "all-mail" {
        w.push("NOT EXISTS (SELECT 1 FROM folders f WHERE f.account_id=m.account_id AND f.path=m.folder AND f.role IN ('trash','junk','drafts'))".into());
    } else if !role.is_empty() {
        w.push("EXISTS (SELECT 1 FROM folders f WHERE f.account_id=m.account_id AND f.path=m.folder AND f.role=?)".into());
        p.push(Value::Text(role.into()));
    } else if q.search.is_none() {
        w.push("EXISTS (SELECT 1 FROM folders f WHERE f.account_id=m.account_id AND f.path=m.folder AND f.role='inbox')".into());
    } else {
        w.push("NOT EXISTS (SELECT 1 FROM folders f WHERE f.account_id=m.account_id AND f.path=m.folder AND f.role IN ('trash','junk'))".into());
    }
    if let Some(s) = q.search.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let mut fts: Vec<String> = vec![];
        for tok in s.split_whitespace() {
            if let Some(v) = tok.strip_prefix("from:") {
                w.push("(m.from_addr LIKE ? OR m.from_name LIKE ?)".into());
                p.push(Value::Text(format!("%{v}%")));
                p.push(Value::Text(format!("%{v}%")));
            } else if tok == "is:unread" {
                w.push("m.seen=0".into());
            } else if tok == "is:starred" {
                w.push("m.flagged=1".into());
            } else if tok == "has:attachment" {
                w.push("m.has_attach=1".into());
            } else {
                let clean: String = tok.chars().filter(|c| c.is_alphanumeric() || *c == '@' || *c == '.' || *c == '-' || *c == '_').collect();
                if !clean.is_empty() {
                    fts.push(format!("\"{clean}\"*"));
                }
            }
        }
        if !fts.is_empty() {
            w.push("m.rowid IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)".into());
            p.push(Value::Text(fts.join(" ")));
        }
    }
    w.join(" AND ")
}

fn cte(where_: &str) -> String {
    format!(
        "WITH scoped AS (SELECT m.*, ROW_NUMBER() OVER (PARTITION BY m.account_id, m.thread_id ORDER BY m.date DESC, m.uid DESC) rn,
            COUNT(*) OVER (PARTITION BY m.account_id, m.thread_id) cnt,
            SUM(CASE WHEN m.seen=0 THEN 1 ELSE 0 END) OVER (PARTITION BY m.account_id, m.thread_id) unread_cnt,
            GROUP_CONCAT(m.id, char(30)) OVER (PARTITION BY m.account_id, m.thread_id) ids
         FROM messages m WHERE {where_})"
    )
}

#[tauri::command]
pub fn list_threads(st: St<'_>, query: ListQuery) -> Result<Vec<ThreadRow>> {
    let mut p = vec![];
    let w = scope(&query, &mut p);
    let mut top = vec!["rn=1".to_string()];
    match query.view.as_str() {
        "needs" => top.push("((action<>'' AND answered=0) OR flagged=1)".into()),
        "vip" => top.push("lower(from_addr) IN (SELECT email FROM contacts WHERE vip=1)".into()),
        "unread" => top.push("unread_cnt>0".into()),
        "tag" => {
            top.push("tag=?".into());
            p.push(Value::Text(query.tag.clone().unwrap_or_default()));
        }
        _ => {}
    }
    let limit = if query.limit <= 0 { 100 } else { query.limit };
    let sql = format!(
        "{} SELECT id, account_id, folder, thread_id, subject, snippet, from_name, from_addr, to_json, date, cnt, unread_cnt, flagged, answered, has_attach, tag, action, snoozed_until, draft, ids
         FROM scoped WHERE {} ORDER BY date DESC LIMIT {} OFFSET {}",
        cte(&w),
        top.join(" AND "),
        limit,
        query.offset.max(0)
    );
    st.db.with(|c| {
        let mut s = c.prepare(&sql)?;
        let rows = s
            .query_map(rusqlite::params_from_iter(p.iter()), |r| {
                let to_json: String = r.get(8)?;
                Ok(ThreadRow {
                    id: r.get(0)?,
                    account_id: r.get(1)?,
                    folder: r.get(2)?,
                    thread_id: r.get(3)?,
                    subject: r.get(4)?,
                    snippet: r.get(5)?,
                    from_name: r.get(6)?,
                    from_addr: r.get(7)?,
                    to: serde_json::from_str(&to_json).unwrap_or_default(),
                    date: r.get(9)?,
                    count: r.get(10)?,
                    unread_count: r.get(11)?,
                    flagged: r.get(12)?,
                    answered: r.get(13)?,
                    has_attach: r.get(14)?,
                    tag: r.get(15)?,
                    action: r.get(16)?,
                    snoozed_until: r.get(17)?,
                    draft: r.get(18)?,
                    ids: r.get::<_, String>(19)?.split('\u{1e}').map(String::from).collect(),
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>();
        rows
    })
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub needs: i64,
    pub vip: i64,
    pub unread: i64,
    pub tags: HashMap<String, i64>,
}

#[tauri::command]
pub fn thread_counts(st: St<'_>, account_id: Option<String>) -> Result<Counts> {
    let q = ListQuery { account_id, role: Some("inbox".into()), ..Default::default() };
    let mut p = vec![];
    let w = scope(&q, &mut p);
    let sql = format!(
        "{} SELECT tag,
            SUM(CASE WHEN (action<>'' AND answered=0) OR flagged=1 THEN 1 ELSE 0 END),
            SUM(CASE WHEN unread_cnt>0 AND lower(from_addr) IN (SELECT email FROM contacts WHERE vip=1) THEN 1 ELSE 0 END),
            SUM(CASE WHEN unread_cnt>0 THEN 1 ELSE 0 END)
         FROM scoped WHERE rn=1 GROUP BY tag",
        cte(&w)
    );
    st.db.with(|c| {
        let mut s = c.prepare(&sql)?;
        let mut out = Counts::default();
        let mut rows = s.query(rusqlite::params_from_iter(p.iter()))?;
        while let Some(r) = rows.next()? {
            let tag: String = r.get(0)?;
            let (needs, vip, unread): (i64, i64, i64) = (r.get(1)?, r.get(2)?, r.get(3)?);
            out.needs += needs;
            out.vip += vip;
            out.unread += unread;
            if !tag.is_empty() {
                out.tags.insert(tag, unread);
            }
        }
        Ok(out)
    })
}

#[tauri::command]
pub fn list_folders(st: St<'_>) -> Result<Vec<FolderRow>> {
    st.db.with(|c| {
        let mut s = c.prepare(
            "SELECT f.account_id, f.path, f.name, f.role, f.delim,
                COALESCE((SELECT COUNT(*) FROM messages m WHERE m.account_id=f.account_id AND m.folder=f.path AND m.seen=0 AND m.snoozed_until=0),0),
                COALESCE((SELECT COUNT(*) FROM messages m WHERE m.account_id=f.account_id AND m.folder=f.path),0)
             FROM folders f WHERE f.selectable=1 ORDER BY f.account_id, CASE f.role WHEN 'inbox' THEN 0 WHEN 'drafts' THEN 1 WHEN 'sent' THEN 2 WHEN 'archive' THEN 3 WHEN 'junk' THEN 4 WHEN 'trash' THEN 5 ELSE 6 END, f.path",
        )?;
        let v = s
            .query_map([], |r| {
                Ok(FolderRow { account_id: r.get(0)?, path: r.get(1)?, name: r.get(2)?, role: r.get(3)?, delim: r.get(4)?, unread: r.get(5)?, total: r.get(6)? })
            })?
            .collect::<rusqlite::Result<Vec<_>>>();
        v
    })
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentRow {
    pub idx: i64,
    pub filename: String,
    pub mime: String,
    pub size: i64,
    pub inline: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageFull {
    pub id: String,
    pub account_id: String,
    pub folder: String,
    pub thread_id: String,
    pub message_id: String,
    pub references: String,
    pub subject: String,
    pub from: Addr,
    pub to: Vec<Addr>,
    pub cc: Vec<Addr>,
    pub reply_to: String,
    pub date: i64,
    pub seen: bool,
    pub flagged: bool,
    pub answered: bool,
    pub draft: bool,
    pub body_text: String,
    pub body_html: String,
    pub body_loaded: bool,
    pub attachments: Vec<AttachmentRow>,
    pub list_unsub: String,
}

fn load_message(st: &State, id: &str) -> Result<MessageFull> {
    st.db.with(|c| {
        let mut m = c.query_row(
            "SELECT id, account_id, folder, thread_id, message_id, refs, in_reply_to, subject, from_name, from_addr, to_json, cc_json, reply_to, date, seen, flagged, answered, draft, body_text, body_html, body_loaded, list_unsub
             FROM messages WHERE id=?1",
            [id],
            |r| {
                let to: String = r.get(10)?;
                let cc: String = r.get(11)?;
                let refs: String = r.get(5)?;
                let irt: String = r.get(6)?;
                Ok(MessageFull {
                    id: r.get(0)?,
                    account_id: r.get(1)?,
                    folder: r.get(2)?,
                    thread_id: r.get(3)?,
                    message_id: r.get(4)?,
                    references: if irt.is_empty() || refs.contains(&irt) { refs } else { format!("{refs} {irt}").trim().to_string() },
                    subject: r.get(7)?,
                    from: Addr { name: r.get(8)?, address: r.get(9)? },
                    to: serde_json::from_str(&to).unwrap_or_default(),
                    cc: serde_json::from_str(&cc).unwrap_or_default(),
                    reply_to: r.get(12)?,
                    date: r.get(13)?,
                    seen: r.get(14)?,
                    flagged: r.get(15)?,
                    answered: r.get(16)?,
                    draft: r.get(17)?,
                    body_text: r.get(18)?,
                    body_html: r.get(19)?,
                    body_loaded: r.get(20)?,
                    attachments: vec![],
                    list_unsub: r.get(21)?,
                })
            },
        )?;
        let mut s = c.prepare("SELECT idx, filename, mime, size, inline FROM attachments WHERE message_id=?1 ORDER BY idx")?;
        m.attachments = s
            .query_map([id], |r| Ok(AttachmentRow { idx: r.get(0)?, filename: r.get(1)?, mime: r.get(2)?, size: r.get(3)?, inline: r.get(4)? }))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(m)
    })
}

async fn ensure_body(st: &State, id: &str) -> Result<()> {
    let (acct, folder, uid) = parse_msg_id(id)?;
    let (fa, ff) = (acct.clone(), folder.clone());
    let raw = st.with_imap(&acct, move |s| Box::pin(async move { let _ = &fa; imap::fetch_raw(s, &ff, uid).await })).await?;
    let date: i64 = st.db.with(|c| c.query_row("SELECT date FROM messages WHERE id=?1", [id], |r| r.get(0)))?;
    let Some(p) = parse::parse(&raw, date, true) else { return err("Could not parse message") };
    st.db.with(|c| {
        c.execute("UPDATE messages SET body_text=?2, body_html=?3, body_loaded=1, has_attach=?4 WHERE id=?1", params![id, p.body_text, p.body_html, p.attachments.iter().any(|a| !a.inline)])?;
        c.execute("DELETE FROM attachments WHERE message_id=?1", [id])?;
        for (i, a) in p.attachments.iter().enumerate() {
            c.execute(
                "INSERT INTO attachments(message_id,idx,filename,mime,size,content_id,inline) VALUES(?1,?2,?3,?4,?5,?6,?7)",
                params![id, i as i64, a.filename, a.mime, a.size as i64, a.content_id, a.inline],
            )?;
        }
        Ok(())
    })
}

#[tauri::command]
pub async fn get_thread(st: St<'_>, account_id: String, thread_id: String, include_all: Option<bool>) -> Result<Vec<MessageFull>> {
    let ids: Vec<(String, bool)> = st.db.with(|c| {
        let mut s = c.prepare(
            "SELECT m.id, m.body_loaded, EXISTS(SELECT 1 FROM folders f WHERE f.account_id=m.account_id AND f.path=m.folder AND f.role IN ('trash','junk')) bad
             FROM messages m WHERE m.account_id=?1 AND m.thread_id=?2 ORDER BY m.date ASC, m.uid ASC",
        )?;
        let rows = s.query_map(params![account_id, thread_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?, r.get::<_, bool>(2)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let any_good = rows.iter().any(|r| !r.2);
        Ok(rows.into_iter().filter(|r| include_all.unwrap_or(false) || !any_good || !r.2).map(|r| (r.0, r.1)).collect())
    })?;
    for (id, loaded) in &ids {
        if !loaded {
            if let Err(e) = ensure_body(&st, id).await {
                eprintln!("body load failed for {id}: {}", e.0);
            }
        }
    }
    ids.iter().map(|(id, _)| load_message(&st, id)).collect()
}

type Groups = HashMap<(String, String), Vec<u32>>;

fn group(ids: &[String]) -> Result<Groups> {
    let mut g: Groups = HashMap::new();
    for id in ids {
        let (a, f, u) = parse_msg_id(id)?;
        g.entry((a, f)).or_default().push(u);
    }
    Ok(g)
}

fn local_update(st: &State, ids: &[String], col: &str, val: bool) -> Result<()> {
    st.db.with(|c| {
        for id in ids {
            c.execute(&format!("UPDATE messages SET {col}=?2 WHERE id=?1"), params![id, val])?;
        }
        Ok(())
    })
}

fn local_remove(st: &State, ids: &[String]) -> Result<()> {
    st.db.with(|c| {
        for id in ids {
            c.execute("DELETE FROM attachments WHERE message_id=?1", [id])?;
            c.execute("DELETE FROM messages WHERE id=?1", [id])?;
        }
        Ok(())
    })
}

async fn flag_op(st: &State, ids: &[String], flag: &'static str, add: bool) -> Result<()> {
    for ((acct, folder), uids) in group(ids)? {
        st.with_imap(&acct, move |s| Box::pin(async move { imap::set_flag(s, &folder, &uids, flag, add).await })).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn mark_read(st: St<'_>, ids: Vec<String>, read: bool) -> Result<()> {
    local_update(&st, &ids, "seen", read)?;
    spawn_flag(&st, ids, "\\Seen", read);
    Ok(())
}

#[tauri::command]
pub async fn mark_starred(st: St<'_>, ids: Vec<String>, starred: bool) -> Result<()> {
    local_update(&st, &ids, "flagged", starred)?;
    spawn_flag(&st, ids, "\\Flagged", starred);
    Ok(())
}

fn spawn_flag(st: &State, ids: Vec<String>, flag: &'static str, add: bool) {
    let st = st.clone();
    tokio::spawn(async move {
        if let Err(e) = flag_op(&st, &ids, flag, add).await {
            st.emit("sync-error", e.0);
        }
    });
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Dest {
    pub role: Option<String>,
    pub path: Option<String>,
}

fn resolve_dest(st: &State, acct: &str, d: &Dest) -> Result<Option<String>> {
    if let Some(p) = &d.path {
        return Ok(Some(p.clone()));
    }
    let role = d.role.clone().unwrap_or_default();
    let find = |r: &str| -> Option<String> {
        st.db.with(|c| c.query_row("SELECT path FROM folders WHERE account_id=?1 AND role=?2 AND selectable=1 LIMIT 1", params![acct, r], |x| x.get(0))).ok()
    };
    Ok(find(&role).or_else(|| if role == "archive" { find("all") } else { None }))
}

async fn move_group(st: &State, acct: String, folder: String, uids: Vec<u32>, d: &Dest) -> Result<()> {
    let dest = resolve_dest(st, &acct, d)?;
    let src_role: String = st
        .db
        .with(|c| c.query_row("SELECT role FROM folders WHERE account_id=?1 AND path=?2", params![acct, folder], |r| r.get(0)))
        .unwrap_or_default();
    let permanent = matches!(d.role.as_deref(), Some("trash")) && (src_role == "trash" || src_role == "junk" || dest.is_none());
    if permanent {
        return st.with_imap(&acct, move |s| Box::pin(async move { imap::expunge_uids(s, &folder, &uids).await })).await;
    }
    let dest = match dest {
        Some(d) => d,
        None if d.role.as_deref() == Some("archive") => {
            let (a2, st2) = (acct.clone(), st.clone());
            st.with_imap(&acct, move |s| {
                Box::pin(async move {
                    s.create("Archive").await.ok();
                    imap::sync_folders(s, &st2.db, &a2).await?;
                    Ok(())
                })
            })
            .await?;
            "Archive".into()
        }
        None => return err("No destination folder available on this account"),
    };
    let dst = dest.clone();
    st.with_imap(&acct, move |s| Box::pin(async move { imap::move_to(s, &folder, &uids, &dst).await })).await?;
    let st2 = st.clone();
    tokio::spawn(async move {
        let _ = sync::sync_one_folder(&st2, &acct, &dest).await;
    });
    Ok(())
}

#[tauri::command]
pub async fn move_messages(st: St<'_>, ids: Vec<String>, dest: Dest) -> Result<()> {
    let groups = group(&ids)?;
    local_remove(&st, &ids)?;
    let mut first_err = None;
    for ((acct, folder), uids) in groups {
        if let Err(e) = move_group(&st, acct, folder, uids, &dest).await {
            first_err.get_or_insert(e);
        }
    }
    match first_err {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

#[tauri::command]
pub async fn snooze_messages(st: St<'_>, ids: Vec<String>, until: i64) -> Result<()> {
    st.db.with(|c| {
        for id in &ids {
            c.execute("UPDATE messages SET snoozed_until=?2 WHERE id=?1", params![id, until])?;
        }
        Ok(())
    })
}

#[tauri::command]
pub async fn empty_folder(st: St<'_>, account_id: String, folder: String) -> Result<()> {
    let uids: Vec<u32> = st.db.with(|c| {
        let mut s = c.prepare("SELECT uid FROM messages WHERE account_id=?1 AND folder=?2")?;
        let v = s.query_map(params![account_id, folder], |r| r.get(0))?.collect::<rusqlite::Result<Vec<u32>>>();
        v
    })?;
    st.db.with(|c| c.execute("DELETE FROM messages WHERE account_id=?1 AND folder=?2", params![account_id, folder]).map(|_| ()))?;
    st.with_imap(&account_id, move |s| Box::pin(async move { imap::expunge_uids(s, &folder, &uids).await })).await
}

#[tauri::command]
pub async fn create_folder(st: St<'_>, account_id: String, name: String) -> Result<()> {
    let (st2, a) = (st.inner().clone(), account_id.clone());
    st.with_imap(&account_id, move |s| {
        Box::pin(async move {
            s.create(&name).await?;
            imap::sync_folders(s, &st2.db, &a).await
        })
    })
    .await
}

#[tauri::command]
pub async fn delete_folder(st: St<'_>, account_id: String, path: String) -> Result<()> {
    let (st2, a) = (st.inner().clone(), account_id.clone());
    st.with_imap(&account_id, move |s| {
        Box::pin(async move {
            s.delete(&path).await?;
            imap::sync_folders(s, &st2.db, &a).await
        })
    })
    .await
}

#[tauri::command]
pub async fn load_older(st: St<'_>, account_id: String, folder: String, count: Option<usize>) -> Result<usize> {
    let (st2, a, f) = (st.inner().clone(), account_id.clone(), folder.clone());
    let n = st.with_imap(&account_id, move |s| Box::pin(async move { imap::load_older(s, &st2.db, &a, &f, count.unwrap_or(100)).await })).await?;
    st.emit("mail-changed", sync::Changed { account_id });
    Ok(n)
}

#[tauri::command]
pub async fn refresh_folder(st: St<'_>, account_id: String, folder: String) -> Result<()> {
    sync::sync_one_folder(&st, &account_id, &folder).await
}

fn sent_append_needed(host: &str) -> bool {
    !(host.contains("gmail") || host.contains("office365") || host.contains("outlook"))
}

fn upsert_contacts(st: &State, addrs: &[&Addr]) {
    let _ = st.db.with(|c| {
        for a in addrs {
            c.execute(
                "INSERT INTO contacts(email,name,last_used,uses) VALUES(?1,?2,?3,1) ON CONFLICT(email) DO UPDATE SET uses=uses+1, last_used=excluded.last_used, name=CASE WHEN excluded.name<>'' THEN excluded.name ELSE name END",
                params![a.address.to_lowercase(), a.name, now()],
            )?;
        }
        Ok(())
    });
}

fn find_draft(st: &State, acct: &str, mid: &str) -> Option<(String, u32)> {
    st.db
        .with(|c| {
            c.query_row(
                "SELECT m.folder, m.uid FROM messages m JOIN folders f ON f.account_id=m.account_id AND f.path=m.folder
                 WHERE m.account_id=?1 AND m.message_id=?2 AND f.role='drafts' LIMIT 1",
                params![acct, mid.trim_matches(['<', '>'])],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
        })
        .ok()
}

async fn drop_draft(st: &State, acct: &str, mid: &str) {
    if let Some((folder, uid)) = find_draft(st, acct, mid) {
        let _ = st.db.with(|c| c.execute("DELETE FROM messages WHERE id=?1", [imap::msg_id(acct, &folder, uid)]));
        let _ = st.with_imap(acct, move |s| Box::pin(async move { imap::expunge_uids(s, &folder, &[uid]).await })).await;
    }
}

fn new_message_id(email: &str) -> String {
    let domain = email.rsplit('@').next().unwrap_or("localhost");
    format!("<{}@{}>", uuid::Uuid::new_v4(), domain)
}

#[tauri::command]
pub async fn send_mail(st: St<'_>, out: Outgoing) -> Result<()> {
    let acct = st.account(&out.account_id)?;
    let mid = new_message_id(&acct.email);
    crate::guard::check_outgoing(&st, &out)?;
    let msg = smtp::build(&acct, &out, &mid, true)?;
    let raw = msg.formatted();
    st.smtp_send(&acct, msg).await?;
    let all: Vec<&Addr> = out.to.iter().chain(&out.cc).chain(&out.bcc).collect();
    upsert_contacts(&st, &all);

    if sent_append_needed(&acct.imap_host) {
        let find_sent = || -> Option<String> { st.db.with(|c| c.query_row("SELECT path FROM folders WHERE account_id=?1 AND role='sent' LIMIT 1", [&acct.id], |r| r.get(0))).ok() };
        let mut sent = find_sent();
        if sent.is_none() {
            // Fresh or self-hosted mailboxes may have no Sent folder yet; create one so sent mail is kept.
            let (st3, a3) = (st.inner().clone(), acct.id.clone());
            let _ = st
                .with_imap(&acct.id, move |s| {
                    Box::pin(async move {
                        let _ = s.create("Sent").await;
                        imap::sync_folders(s, &st3.db, &a3).await
                    })
                })
                .await;
            sent = find_sent();
        }
        if let Some(sent) = sent {
            let (st2, a, s2) = (st.inner().clone(), acct.id.clone(), sent.clone());
            let r = st.with_imap(&acct.id, move |s| Box::pin(async move { imap::append(s, &s2, Some("(\\Seen)"), &raw).await })).await;
            if r.is_ok() {
                tokio::spawn(async move {
                    let _ = sync::sync_one_folder(&st2, &a, &sent).await;
                });
            }
        }
    }
    if !out.in_reply_to.is_empty() {
        let orig: Option<(String, String)> = st
            .db
            .with(|c| {
                c.query_row(
                    "SELECT id, folder FROM messages WHERE account_id=?1 AND message_id=?2 LIMIT 1",
                    params![acct.id, out.in_reply_to.trim_matches(['<', '>'])],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
            })
            .ok();
        if let Some((id, _)) = orig {
            let _ = local_update(&st, &[id.clone()], "answered", true);
            let _ = flag_op(&st, &[id], "\\Answered", true).await;
        }
    }
    if let Some(d) = &out.draft_id {
        drop_draft(&st, &acct.id, d).await;
    }
    Ok(())
}

#[tauri::command]
pub async fn save_draft(st: St<'_>, out: Outgoing) -> Result<String> {
    let acct = st.account(&out.account_id)?;
    let mid = out.draft_id.clone().unwrap_or_else(|| new_message_id(&acct.email));
    crate::guard::check_outgoing(&st, &out)?;
    let msg = smtp::build(&acct, &out, &mid, false)?;
    let raw = msg.formatted();
    let drafts: Option<String> = st.db.with(|c| c.query_row("SELECT path FROM folders WHERE account_id=?1 AND role='drafts' LIMIT 1", [&acct.id], |r| r.get(0))).ok();
    let Some(drafts) = drafts else { return err("This account has no Drafts folder") };
    let old = find_draft(&st, &acct.id, &mid);
    let d2 = drafts.clone();
    st.with_imap(&acct.id, move |s| Box::pin(async move { imap::append(s, &d2, Some("(\\Draft \\Seen)"), &raw).await })).await?;
    if let Some((folder, uid)) = old {
        let _ = st.db.with(|c| c.execute("DELETE FROM messages WHERE id=?1", [imap::msg_id(&acct.id, &folder, uid)]));
        let _ = st.with_imap(&acct.id, move |s| Box::pin(async move { imap::expunge_uids(s, &folder, &[uid]).await })).await;
    }
    let (st2, a) = (st.inner().clone(), acct.id.clone());
    tokio::spawn(async move {
        let _ = sync::sync_one_folder(&st2, &a, &drafts).await;
    });
    Ok(mid)
}

#[tauri::command]
pub async fn discard_draft(st: St<'_>, account_id: String, message_id: String) -> Result<()> {
    drop_draft(&st, &account_id, &message_id).await;
    st.emit("mail-changed", sync::Changed { account_id });
    Ok(())
}

#[tauri::command]
pub async fn save_attachment(st: St<'_>, id: String, idx: usize) -> Result<String> {
    let (acct, folder, uid) = parse_msg_id(&id)?;
    let raw = st.with_imap(&acct, move |s| Box::pin(async move { imap::fetch_raw(s, &folder, uid).await })).await?;
    let (name, _mime, bytes) = parse::attachment_bytes(&raw, idx).ok_or_else(|| crate::error::AppError("Attachment not found".into()))?;
    let dir = crate::guard::attach_dir().join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir_all(&dir)?;
    let safe: String = name.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "_");
    let dest = dir.join(if safe.trim_matches('.').is_empty() { "attachment".to_string() } else { safe });
    std::fs::write(&dest, bytes)?;
    Ok(dest.to_string_lossy().into_owned())
}

/// Saves an attachment where the user chooses, using a native dialog opened from Rust (the webview never supplies a path).
#[tauri::command]
pub async fn save_attachment_as(app: tauri::AppHandle, st: St<'_>, id: String, idx: usize) -> Result<Option<String>> {
    let (acct, folder, uid) = parse_msg_id(&id)?;
    let raw = st.with_imap(&acct, move |s| Box::pin(async move { imap::fetch_raw(s, &folder, uid).await })).await?;
    let (name, _mime, bytes) = parse::attachment_bytes(&raw, idx).ok_or_else(|| crate::error::AppError("Attachment not found".into()))?;
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        let app2 = app.clone();
        let n = name.clone();
        let picked = tauri::async_runtime::spawn_blocking(move || app2.dialog().file().set_file_name(&n).blocking_save_file())
            .await
            .map_err(|e| crate::error::AppError(e.to_string()))?;
        let Some(fp) = picked else { return Ok(None) };
        let path = fp.into_path().map_err(|e| crate::error::AppError(e.to_string()))?;
        std::fs::write(&path, bytes)?;
        st.remember_written(path.clone());
        Ok(Some(path.to_string_lossy().into_owned()))
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, name, bytes);
        err("Saving to a chosen folder isn't available on mobile. Use Open instead.")
    }
}

#[derive(Serialize)]
pub struct Picked {
    pub path: String,
    pub name: String,
}

/// Native file picker for outgoing attachments. Picked files are granted to the app; arbitrary paths are refused later.
#[tauri::command]
pub async fn pick_attachments(app: tauri::AppHandle, st: St<'_>) -> Result<Vec<Picked>> {
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        let app2 = app.clone();
        let files = tauri::async_runtime::spawn_blocking(move || app2.dialog().file().blocking_pick_files())
            .await
            .map_err(|e| crate::error::AppError(e.to_string()))?;
        let mut out = vec![];
        for f in files.unwrap_or_default() {
            if let Ok(p) = f.into_path() {
                st.grant(p.clone());
                out.push(Picked { name: p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(), path: p.to_string_lossy().into_owned() });
            }
        }
        Ok(out)
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, st);
        Ok(vec![])
    }
}

#[derive(Serialize)]
pub struct Contact {
    pub name: String,
    pub email: String,
    pub vip: bool,
}

#[tauri::command]
pub fn search_contacts(st: St<'_>, q: String) -> Result<Vec<Contact>> {
    let like = format!("%{}%", q.trim());
    st.db.with(|c| {
        let mut s = c.prepare(
            "SELECT name, email, vip FROM (
               SELECT name, email, vip, uses AS score FROM contacts WHERE email LIKE ?1 OR name LIKE ?1
               UNION ALL
               SELECT from_name, from_addr, 0, 0 FROM messages WHERE from_addr<>'' AND (from_addr LIKE ?1 OR from_name LIKE ?1)
             ) GROUP BY lower(email) ORDER BY MAX(score) DESC LIMIT 8",
        )?;
        let v = s.query_map([like], |r| Ok(Contact { name: r.get(0)?, email: r.get(1)?, vip: r.get(2)? }))?.collect::<rusqlite::Result<Vec<_>>>();
        v
    })
}

#[tauri::command]
pub fn list_vips(st: St<'_>) -> Result<Vec<Contact>> {
    st.db.with(|c| {
        let mut s = c.prepare("SELECT name, email, vip FROM contacts WHERE vip=1 ORDER BY name")?;
        let v = s.query_map([], |r| Ok(Contact { name: r.get(0)?, email: r.get(1)?, vip: r.get(2)? }))?.collect::<rusqlite::Result<Vec<_>>>();
        v
    })
}

#[tauri::command]
pub fn set_vip(st: St<'_>, email: String, name: Option<String>, vip: bool) -> Result<()> {
    st.db.with(|c| {
        c.execute(
            "INSERT INTO contacts(email,name,vip) VALUES(?1,?2,?3) ON CONFLICT(email) DO UPDATE SET vip=excluded.vip",
            params![email.to_lowercase(), name.unwrap_or_default(), vip],
        )
        .map(|_| ())
    })
}

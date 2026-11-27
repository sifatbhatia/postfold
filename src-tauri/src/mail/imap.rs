use super::parse;
use super::rules;
use crate::db::{now, Account, Db};
use crate::error::{err, Result};
use crate::state::{Cred, Inner};
use async_imap::types::{Flag, NameAttribute};
use futures::future::BoxFuture;
use futures::TryStreamExt;
use rusqlite::params;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::net::TcpStream;
use tokio_rustls::client::TlsStream;

pub type Stream = TlsStream<TcpStream>;
pub type Sess = async_imap::Session<Stream>;

pub struct Slot {
    pub sess: Option<Sess>,
    pub last: Instant,
}

impl Default for Slot {
    fn default() -> Self {
        Slot { sess: None, last: Instant::now() }
    }
}

struct XOAuth2 {
    user: String,
    token: String,
}

impl async_imap::Authenticator for XOAuth2 {
    type Response = String;
    fn process(&mut self, _: &[u8]) -> Self::Response {
        format!("user={}\x01auth=Bearer {}\x01\x01", self.user, self.token)
    }
}

#[derive(Debug)]
struct AcceptAny(Arc<rustls::crypto::CryptoProvider>);

impl rustls::client::danger::ServerCertVerifier for AcceptAny {
    fn verify_server_cert(
        &self,
        _: &rustls_pki_types::CertificateDer<'_>,
        _: &[rustls_pki_types::CertificateDer<'_>],
        _: &rustls_pki_types::ServerName<'_>,
        _: &[u8],
        _: rustls_pki_types::UnixTime,
    ) -> std::result::Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(rustls::client::danger::ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(&self, m: &[u8], c: &rustls_pki_types::CertificateDer<'_>, d: &rustls::DigitallySignedStruct) -> std::result::Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(m, c, d, &self.0.signature_verification_algorithms)
    }
    fn verify_tls13_signature(&self, m: &[u8], c: &rustls_pki_types::CertificateDer<'_>, d: &rustls::DigitallySignedStruct) -> std::result::Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(m, c, d, &self.0.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        self.0.signature_verification_algorithms.supported_schemes()
    }
}

pub fn tls_connector(insecure: bool) -> tokio_rustls::TlsConnector {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let builder = rustls::ClientConfig::builder_with_provider(provider.clone()).with_safe_default_protocol_versions().unwrap();
    let cfg = if insecure {
        builder.dangerous().with_custom_certificate_verifier(Arc::new(AcceptAny(provider))).with_no_client_auth()
    } else {
        let mut roots = rustls::RootCertStore::empty();
        roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        builder.with_root_certificates(roots).with_no_client_auth()
    };
    tokio_rustls::TlsConnector::from(Arc::new(cfg))
}

pub async fn connect(a: &Account, cred: &Cred) -> Result<Sess> {
    let tcp = tokio::time::timeout(
        Duration::from_secs(20),
        TcpStream::connect((a.imap_host.as_str(), a.imap_port)),
    )
    .await
    .map_err(|_| crate::error::AppError(format!("Timed out connecting to {}", a.imap_host)))??;
    let name = rustls_pki_types::ServerName::try_from(a.imap_host.clone())?;
    let conn = tls_connector(a.allow_insecure);
    let client = if a.imap_security == "starttls" {
        let mut c = async_imap::Client::new(tcp);
        c.read_response().await?.ok_or_else(|| crate::error::AppError("No IMAP greeting".into()))?;
        c.run_command_and_check_ok("STARTTLS", None).await?;
        let tls = conn.connect(name, c.into_inner()).await?;
        async_imap::Client::new(tls)
    } else {
        let tls = conn.connect(name, tcp).await?;
        let mut c = async_imap::Client::new(tls);
        c.read_response().await?.ok_or_else(|| crate::error::AppError("No IMAP greeting".into()))?;
        c
    };
    let user = if a.username.is_empty() { a.email.clone() } else { a.username.clone() };
    let sess = match cred {
        Cred::Password(pw) => client.login(&user, pw).await.map_err(|(e, _)| crate::error::AppError(format!("Login failed: {e}")))?,
        Cred::OAuth(tok) => client
            .authenticate("XOAUTH2", XOAuth2 { user: a.email.clone(), token: tok.clone() })
            .await
            .map_err(|(e, _)| crate::error::AppError(format!("OAuth login failed: {e}")))?,
    };
    Ok(sess)
}

impl Inner {
    pub async fn with_imap<T, F>(&self, account_id: &str, f: F) -> Result<T>
    where
        F: for<'a> FnOnce(&'a mut Sess) -> BoxFuture<'a, Result<T>>,
    {
        let slot = self.slot(account_id);
        let mut g = slot.lock().await;
        if g.last.elapsed() > Duration::from_secs(45) {
            if let Some(s) = g.sess.as_mut() {
                if s.noop().await.is_err() {
                    g.sess = None;
                }
            }
        }
        if g.sess.is_none() {
            let a = self.account(account_id.split('#').next().unwrap_or(account_id))?;
            let cred = self.credentials(&a).await?;
            g.sess = Some(connect(&a, &cred).await?);
        }
        let r = f(g.sess.as_mut().unwrap()).await;
        if r.is_err() {
            g.sess = None;
        }
        g.last = Instant::now();
        r
    }

    pub async fn drop_session(&self, account_id: &str) {
        let slot = self.slot(account_id);
        slot.lock().await.sess = None;
    }
}

#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FolderRow {
    pub account_id: String,
    pub path: String,
    pub name: String,
    pub role: String,
    pub delim: String,
    pub unread: i64,
    pub total: i64,
}

fn role_for(path: &str, attrs: &[NameAttribute<'_>]) -> String {
    for a in attrs {
        let r = match a {
            NameAttribute::Sent => "sent",
            NameAttribute::Drafts => "drafts",
            NameAttribute::Trash => "trash",
            NameAttribute::Junk => "junk",
            NameAttribute::Archive => "archive",
            NameAttribute::All => "all",
            NameAttribute::Flagged => "flagged",
            _ => continue,
        };
        return r.into();
    }
    if path.eq_ignore_ascii_case("INBOX") {
        return "inbox".into();
    }
    let l = path.to_lowercase();
    let leaf = l.rsplit(['/', '.']).next().unwrap_or(&l);
    match leaf {
        "sent" | "sent items" | "sent mail" | "sent messages" => "sent",
        "drafts" | "draft" => "drafts",
        "trash" | "deleted items" | "deleted messages" | "bin" => "trash",
        "junk" | "spam" | "junk email" | "junk e-mail" => "junk",
        "archive" | "archives" => "archive",
        _ => "",
    }
    .into()
}

pub async fn sync_folders(sess: &mut Sess, db: &Db, acct: &str) -> Result<()> {
    let names: Vec<_> = sess.list(Some(""), Some("*")).await?.try_collect().await?;
    let mut seen = HashSet::new();
    for n in &names {
        let path = n.name().to_string();
        let selectable = !n.attributes().iter().any(|a| matches!(a, NameAttribute::NoSelect));
        let delim = n.delimiter().unwrap_or("/").to_string();
        let role = role_for(&path, n.attributes());
        let leaf = path.rsplit(delim.as_str()).next().unwrap_or(&path).to_string();
        let name = if role == "inbox" { "Inbox".to_string() } else { leaf };
        seen.insert(path.clone());
        db.with(|c| {
            c.execute(
                "INSERT INTO folders(account_id,path,name,role,delim,selectable) VALUES(?1,?2,?3,?4,?5,?6)
                 ON CONFLICT(account_id,path) DO UPDATE SET name=excluded.name, role=excluded.role, delim=excluded.delim, selectable=excluded.selectable",
                params![acct, path, name, role, delim, selectable],
            )
            .map(|_| ())
        })?;
    }
    let existing: Vec<String> = db.with(|c| {
        let mut s = c.prepare("SELECT path FROM folders WHERE account_id=?1")?;
        let v = s.query_map([acct], |r| r.get(0))?.collect::<rusqlite::Result<Vec<String>>>();
        v
    })?;
    for p in existing.into_iter().filter(|p| !seen.contains(p)) {
        db.with(|c| {
            c.execute("DELETE FROM messages WHERE account_id=?1 AND folder=?2", params![acct, p])?;
            c.execute("DELETE FROM folders WHERE account_id=?1 AND path=?2", params![acct, p]).map(|_| ())
        })?;
    }
    Ok(())
}

pub fn msg_id(acct: &str, folder: &str, uid: u32) -> String {
    format!("{acct}\u{1f}{folder}\u{1f}{uid}")
}

#[derive(Default, Clone, Debug)]
struct FlagSet {
    seen: bool,
    flagged: bool,
    answered: bool,
    draft: bool,
    deleted: bool,
}

fn flags_of<'a>(it: impl Iterator<Item = Flag<'a>>) -> FlagSet {
    let mut f = FlagSet::default();
    for x in it {
        match x {
            Flag::Seen => f.seen = true,
            Flag::Flagged => f.flagged = true,
            Flag::Answered => f.answered = true,
            Flag::Draft => f.draft = true,
            Flag::Deleted => f.deleted = true,
            _ => {}
        }
    }
    f
}

#[derive(Default, Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewMail {
    pub id: String,
    pub from: String,
    pub subject: String,
    pub snippet: String,
}

fn uid_set(uids: &[u32]) -> String {
    uids.iter().map(|u| u.to_string()).collect::<Vec<_>>().join(",")
}

const PARTIAL: u32 = 65536;

#[allow(clippy::too_many_arguments)]
fn store_message(
    db: &Db,
    tags: &[rules::TagRule],
    acct: &str,
    folder: &str,
    uid: u32,
    raw: &[u8],
    size: u32,
    flags: &FlagSet,
    internal: i64,
) -> Result<Option<NewMail>> {
    let Some(p) = parse::parse(raw, internal, size <= PARTIAL) else { return Ok(None) };
    let id = msg_id(acct, folder, uid);
    let tid = parse::thread_id(&p, &id);
    let complete = size <= PARTIAL;
    let cls = rules::classify(tags, &p.from.address, &p.subject, &p.body_text, !p.list_unsub.is_empty(), flags.answered);
    let (body_text, body_html) = if complete { (p.body_text.as_str(), p.body_html.as_str()) } else { (p.body_text.as_str(), "") };
    let to_json = serde_json::to_string(&p.to)?;
    let cc_json = serde_json::to_string(&p.cc)?;
    let has_attach = !p.attachments.iter().all(|a| a.inline);
    db.with(|c| {
        c.execute(
            "INSERT INTO messages(id,account_id,folder,uid,message_id,in_reply_to,refs,thread_id,subject,from_name,from_addr,to_json,cc_json,reply_to,date,size,snippet,
                seen,flagged,answered,draft,has_attach,body_text,body_html,body_loaded,tag,action,classified,list_unsub)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,?26,?27,1,?28)
             ON CONFLICT(account_id,folder,uid) DO UPDATE SET seen=excluded.seen, flagged=excluded.flagged, answered=excluded.answered, draft=excluded.draft",
            params![
                id, acct, folder, uid, p.message_id, p.in_reply_to, p.refs, tid, p.subject, p.from.name, p.from.address, to_json, cc_json,
                p.reply_to, p.date, size, p.snippet, flags.seen, flags.flagged, flags.answered, flags.draft, has_attach, body_text, body_html,
                complete, cls.tag, cls.action, p.list_unsub
            ],
        )?;
        if complete {
            c.execute("DELETE FROM attachments WHERE message_id=?1", [&id])?;
            for (i, a) in p.attachments.iter().enumerate() {
                c.execute(
                    "INSERT INTO attachments(message_id,idx,filename,mime,size,content_id,inline) VALUES(?1,?2,?3,?4,?5,?6,?7)",
                    params![id, i as i64, a.filename, a.mime, a.size as i64, a.content_id, a.inline],
                )?;
            }
        }
        Ok(())
    })?;
    if !flags.seen {
        let from = if p.from.name.is_empty() { p.from.address.clone() } else { p.from.name.clone() };
        return Ok(Some(NewMail { id, from, subject: p.subject, snippet: p.snippet }));
    }
    Ok(Some(NewMail { id: String::new(), ..Default::default() }))
}

pub struct SyncResult {
    pub new_unread: Vec<NewMail>,
    pub added: usize,
}

pub async fn sync_folder(sess: &mut Sess, db: &Db, acct: &str, path: &str, initial: usize) -> Result<SyncResult> {
    let mbox = sess.select(path).await?;
    let validity = mbox.uid_validity.unwrap_or(0) as i64;
    let (stored_validity, highest): (i64, i64) = db
        .with(|c| c.query_row("SELECT uidvalidity, highest_uid FROM folders WHERE account_id=?1 AND path=?2", params![acct, path], |r| Ok((r.get(0)?, r.get(1)?))))
        .unwrap_or((0, 0));
    let mut highest = highest as u32;
    if stored_validity != 0 && stored_validity != validity {
        db.with(|c| {
            c.execute("DELETE FROM messages WHERE account_id=?1 AND folder=?2", params![acct, path]).map(|_| ())
        })?;
        highest = 0;
    }
    let tags = rules::load_tags(db);
    let mut result = SyncResult { new_unread: vec![], added: 0 };

    if mbox.exists == 0 {
        db.with(|c| {
            c.execute("DELETE FROM messages WHERE account_id=?1 AND folder=?2", params![acct, path])?;
            c.execute("UPDATE folders SET uidvalidity=?3, highest_uid=0 WHERE account_id=?1 AND path=?2", params![acct, path, validity]).map(|_| ())
        })?;
        return Ok(result);
    }

    // reconcile flags + deletions for what we already hold
    let min_local: Option<u32> = db
        .with(|c| c.query_row("SELECT MIN(uid) FROM messages WHERE account_id=?1 AND folder=?2", params![acct, path], |r| r.get::<_, Option<u32>>(0)))?;
    if let Some(min) = min_local {
        let fetched: Vec<_> = sess.uid_fetch(format!("{min}:*"), "(UID FLAGS)").await?.try_collect().await?;
        let mut server: HashMap<u32, FlagSet> = HashMap::new();
        for f in &fetched {
            if let Some(u) = f.uid {
                server.insert(u, flags_of(f.flags()));
            }
        }
        let local: Vec<(u32, bool, bool, bool)> = db.with(|c| {
            let mut s = c.prepare("SELECT uid, seen, flagged, answered FROM messages WHERE account_id=?1 AND folder=?2")?;
            let v = s
                .query_map(params![acct, path], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
                .collect::<rusqlite::Result<Vec<_>>>();
            v
        })?;
        db.with(|c| {
            let tx = c.unchecked_transaction()?;
            for (uid, seen, flagged, answered) in local {
                match server.get(&uid) {
                    None => {
                        tx.execute("DELETE FROM attachments WHERE message_id=?1", [msg_id(acct, path, uid)])?;
                        tx.execute("DELETE FROM messages WHERE id=?1", [msg_id(acct, path, uid)])?;
                    }
                    Some(f) if f.deleted => {
                        tx.execute("DELETE FROM messages WHERE id=?1", [msg_id(acct, path, uid)])?;
                    }
                    Some(f) => {
                        if f.seen != seen || f.flagged != flagged || f.answered != answered {
                            tx.execute(
                                "UPDATE messages SET seen=?2, flagged=?3, answered=?4 WHERE id=?1",
                                params![msg_id(acct, path, uid), f.seen, f.flagged, f.answered],
                            )?;
                        }
                    }
                }
            }
            tx.commit()
        })?;
    }

    // find new uids
    let mut new_uids: Vec<u32> = if highest == 0 {
        let all = sess.uid_search("ALL").await?;
        let mut v: Vec<u32> = all.into_iter().collect();
        v.sort_unstable();
        let skip = v.len().saturating_sub(initial);
        v.split_off(skip)
    } else {
        let fetched: Vec<_> = sess.uid_fetch(format!("{}:*", highest + 1), "(UID)").await?.try_collect().await?;
        fetched.iter().filter_map(|f| f.uid).filter(|u| *u > highest).collect()
    };
    new_uids.sort_unstable();
    new_uids.dedup();
    let is_inbox_initial = highest == 0;

    let (added, hi) = ingest(sess, db, &tags, acct, path, &new_uids, &mut result.new_unread, !is_inbox_initial).await?;
    result.added += added;
    highest = highest.max(hi);
    let new_highest = highest
        .max(new_uids.last().copied().unwrap_or(0))
        .max(mbox.uid_next.map(|n| n.saturating_sub(1)).unwrap_or(0));
    db.with(|c| {
        c.execute(
            "UPDATE folders SET uidvalidity=?3, highest_uid=?4 WHERE account_id=?1 AND path=?2",
            params![acct, path, validity, new_highest],
        )
        .map(|_| ())
    })?;
    Ok(result)
}

pub async fn load_older(sess: &mut Sess, db: &Db, acct: &str, path: &str, count: usize) -> Result<usize> {
    sess.select(path).await?;
    let min: Option<u32> = db.with(|c| c.query_row("SELECT MIN(uid) FROM messages WHERE account_id=?1 AND folder=?2", params![acct, path], |r| r.get(0)))?;
    let Some(min) = min else { return Ok(0) };
    if min <= 1 {
        return Ok(0);
    }
    let all = sess.uid_search(format!("UID 1:{}", min - 1)).await?;
    let mut v: Vec<u32> = all.into_iter().filter(|u| *u < min).collect();
    v.sort_unstable();
    let skip = v.len().saturating_sub(count);
    let v = v.split_off(skip);
    let tags = rules::load_tags(db);
    let (n, _) = ingest(sess, db, &tags, acct, path, &v, &mut vec![], false).await?;
    Ok(n)
}

/// Fetch metadata first, then full bodies for small messages and headers only for large ones.
#[allow(clippy::too_many_arguments)]
async fn ingest(sess: &mut Sess, db: &Db, tags: &[rules::TagRule], acct: &str, path: &str, uids: &[u32], new_unread: &mut Vec<NewMail>, collect_new: bool) -> Result<(usize, u32)> {
    let (mut added, mut highest) = (0usize, 0u32);
    for chunk in uids.chunks(50).rev() {
        let meta: Vec<_> = sess.uid_fetch(uid_set(chunk), "(UID FLAGS INTERNALDATE RFC822.SIZE)").await?.try_collect().await?;
        let mut info: HashMap<u32, (FlagSet, i64, u32)> = HashMap::new();
        for f in &meta {
            if let Some(uid) = f.uid {
                info.insert(uid, (flags_of(f.flags()), f.internal_date().map(|d| d.timestamp()).unwrap_or_else(now), f.size.unwrap_or(0)));
            }
        }
        let (mut small, mut large) = (vec![], vec![]);
        for (u, v) in info.iter().filter(|(_, v)| !v.0.deleted) {
            if v.2 <= PARTIAL {
                small.push(*u);
            } else {
                large.push(*u);
            }
        }
        for (set, headers_only) in [(small, false), (large, true)] {
            if set.is_empty() {
                continue;
            }
            let query = if headers_only { "(UID BODY.PEEK[HEADER])" } else { "(UID BODY.PEEK[])" };
            let fetched: Vec<_> = sess.uid_fetch(uid_set(&set), query).await?.try_collect().await?;
            for f in &fetched {
                let Some(uid) = f.uid else { continue };
                let Some(raw) = (if headers_only { f.header() } else { f.body() }) else { continue };
                let Some((flags, internal, size)) = info.get(&uid) else { continue };
                if let Some(n) = store_message(db, tags, acct, path, uid, raw, if headers_only { (*size).max(PARTIAL + 1) } else { *size }, flags, *internal)? {
                    added += 1;
                    if collect_new && !n.id.is_empty() {
                        new_unread.push(n);
                    }
                }
                highest = highest.max(uid);
            }
        }
        highest = highest.max(chunk.iter().copied().max().unwrap_or(0));
    }
    Ok((added, highest))
}

pub async fn fetch_raw(sess: &mut Sess, folder: &str, uid: u32) -> Result<Vec<u8>> {
    sess.select(folder).await?;
    let fetched: Vec<_> = sess.uid_fetch(uid.to_string(), "(UID BODY.PEEK[])").await?.try_collect().await?;
    fetched
        .iter()
        .find_map(|f| f.body().map(|b| b.to_vec()))
        .ok_or_else(|| crate::error::AppError("Message no longer exists on the server".into()))
}

pub async fn set_flag(sess: &mut Sess, folder: &str, uids: &[u32], flag: &str, add: bool) -> Result<()> {
    if uids.is_empty() {
        return Ok(());
    }
    sess.select(folder).await?;
    let op = if add { "+FLAGS.SILENT" } else { "-FLAGS.SILENT" };
    let _: Vec<_> = sess.uid_store(uid_set(uids), format!("{op} ({flag})")).await?.try_collect().await?;
    Ok(())
}

pub async fn move_to(sess: &mut Sess, folder: &str, uids: &[u32], dest: &str) -> Result<()> {
    if uids.is_empty() || folder == dest {
        return Ok(());
    }
    sess.select(folder).await?;
    let set = uid_set(uids);
    let caps = sess.capabilities().await?;
    if caps.has_str("MOVE") {
        sess.uid_mv(&set, dest).await?;
    } else {
        sess.uid_copy(&set, dest).await?;
        let _: Vec<_> = sess.uid_store(&set, "+FLAGS.SILENT (\\Deleted)").await?.try_collect().await?;
        let _: Vec<_> = sess.uid_expunge(&set).await?.try_collect().await?;
    }
    Ok(())
}

pub async fn expunge_uids(sess: &mut Sess, folder: &str, uids: &[u32]) -> Result<()> {
    if uids.is_empty() {
        return Ok(());
    }
    sess.select(folder).await?;
    let set = uid_set(uids);
    let _: Vec<_> = sess.uid_store(&set, "+FLAGS.SILENT (\\Deleted)").await?.try_collect().await?;
    let _: Vec<_> = sess.uid_expunge(&set).await?.try_collect().await?;
    Ok(())
}

pub async fn append(sess: &mut Sess, folder: &str, flags: Option<&str>, raw: &[u8]) -> Result<()> {
    sess.append(folder, flags, None, raw).await?;
    Ok(())
}

pub fn parse_msg_id(id: &str) -> Result<(String, String, u32)> {
    let mut it = id.split('\u{1f}');
    match (it.next(), it.next(), it.next().and_then(|u| u.parse().ok())) {
        (Some(a), Some(f), Some(u)) => Ok((a.into(), f.into(), u)),
        _ => err("Bad message id"),
    }
}

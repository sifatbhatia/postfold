use crate::error::Result;
use rusqlite::{Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;

pub struct Db(pub Mutex<Connection>);

const SCHEMA: &str = r#"
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS accounts(
  id TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '#3b82f6',
  imap_host TEXT NOT NULL DEFAULT '', imap_port INTEGER NOT NULL DEFAULT 993, imap_security TEXT NOT NULL DEFAULT 'ssl',
  smtp_host TEXT NOT NULL DEFAULT '', smtp_port INTEGER NOT NULL DEFAULT 465, smtp_security TEXT NOT NULL DEFAULT 'ssl',
  username TEXT NOT NULL DEFAULT '', auth TEXT NOT NULL DEFAULT 'password', oauth_provider TEXT NOT NULL DEFAULT '',
  signature TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS folders(
  account_id TEXT NOT NULL, path TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', delim TEXT NOT NULL DEFAULT '/',
  uidvalidity INTEGER NOT NULL DEFAULT 0, highest_uid INTEGER NOT NULL DEFAULT 0, selectable INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(account_id, path)
);
CREATE TABLE IF NOT EXISTS messages(
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL, folder TEXT NOT NULL, uid INTEGER NOT NULL,
  message_id TEXT NOT NULL DEFAULT '', in_reply_to TEXT NOT NULL DEFAULT '', refs TEXT NOT NULL DEFAULT '', thread_id TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '', from_name TEXT NOT NULL DEFAULT '', from_addr TEXT NOT NULL DEFAULT '',
  to_json TEXT NOT NULL DEFAULT '[]', cc_json TEXT NOT NULL DEFAULT '[]', reply_to TEXT NOT NULL DEFAULT '',
  date INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL DEFAULT 0, snippet TEXT NOT NULL DEFAULT '',
  seen INTEGER NOT NULL DEFAULT 0, flagged INTEGER NOT NULL DEFAULT 0, answered INTEGER NOT NULL DEFAULT 0, draft INTEGER NOT NULL DEFAULT 0,
  has_attach INTEGER NOT NULL DEFAULT 0, body_text TEXT NOT NULL DEFAULT '', body_html TEXT NOT NULL DEFAULT '', body_loaded INTEGER NOT NULL DEFAULT 0,
  tag TEXT NOT NULL DEFAULT '', action TEXT NOT NULL DEFAULT '', classified INTEGER NOT NULL DEFAULT 0, snoozed_until INTEGER NOT NULL DEFAULT 0,
  list_unsub TEXT NOT NULL DEFAULT '',
  UNIQUE(account_id, folder, uid)
);
CREATE INDEX IF NOT EXISTS idx_msg_folder_date ON messages(account_id, folder, date DESC);
CREATE INDEX IF NOT EXISTS idx_msg_thread ON messages(account_id, thread_id);
CREATE INDEX IF NOT EXISTS idx_msg_mid ON messages(account_id, message_id);
CREATE TABLE IF NOT EXISTS attachments(
  message_id TEXT NOT NULL, idx INTEGER NOT NULL, filename TEXT NOT NULL DEFAULT '', mime TEXT NOT NULL DEFAULT '',
  size INTEGER NOT NULL DEFAULT 0, content_id TEXT NOT NULL DEFAULT '', inline INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(message_id, idx)
);
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(subject, from_name, from_addr, body_text, content='messages', content_rowid='rowid');
CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, subject, from_name, from_addr, body_text) VALUES (new.rowid, new.subject, new.from_name, new.from_addr, new.body_text);
END;
CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_name, from_addr, body_text) VALUES ('delete', old.rowid, old.subject, old.from_name, old.from_addr, old.body_text);
END;
CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF subject, from_name, from_addr, body_text ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_name, from_addr, body_text) VALUES ('delete', old.rowid, old.subject, old.from_name, old.from_addr, old.body_text);
  INSERT INTO messages_fts(rowid, subject, from_name, from_addr, body_text) VALUES (new.rowid, new.subject, new.from_name, new.from_addr, new.body_text);
END;
CREATE TABLE IF NOT EXISTS calendars(
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL DEFAULT '', remote_id TEXT NOT NULL DEFAULT '', name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#3b82f6', visible INTEGER NOT NULL DEFAULT 1, is_primary INTEGER NOT NULL DEFAULT 0, writable INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS events(
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL DEFAULT '', calendar_id TEXT NOT NULL DEFAULT '', remote_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '',
  start INTEGER NOT NULL, end INTEGER NOT NULL, all_day INTEGER NOT NULL DEFAULT 0, attendees TEXT NOT NULL DEFAULT '[]',
  meet_url TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '', rrule TEXT NOT NULL DEFAULT '', updated INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_events_start ON events(start);
CREATE TABLE IF NOT EXISTS task_lists(
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL DEFAULT '', remote_id TEXT NOT NULL DEFAULT '', name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks(
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL DEFAULT '', list_id TEXT NOT NULL DEFAULT '', remote_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', due INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0,
  priority INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL DEFAULT 0,
  source_message TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS notes(
  id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS contacts(
  email TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', vip INTEGER NOT NULL DEFAULT 0, last_used INTEGER NOT NULL DEFAULT 0, uses INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS outbox(
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL, payload TEXT NOT NULL, created INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
"#;

pub fn open(path: &Path) -> Result<Db> {
    let conn = Connection::open(path)?;
    conn.execute_batch(SCHEMA)?;
    let _ = conn.execute("ALTER TABLE accounts ADD COLUMN allow_insecure INTEGER NOT NULL DEFAULT 0", []);
    Ok(Db(Mutex::new(conn)))
}

impl Db {
    pub fn with<T>(&self, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> Result<T> {
        let c = self.0.lock().map_err(|e| crate::error::AppError(e.to_string()))?;
        Ok(f(&c)?)
    }
    pub fn get_setting(&self, key: &str) -> Option<String> {
        self.with(|c| c.query_row("SELECT value FROM settings WHERE key=?1", [key], |r| r.get(0)).optional())
            .ok()
            .flatten()
    }
    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        self.with(|c| {
            c.execute(
                "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                [key, value],
            )
            .map(|_| ())
        })
    }
}

pub fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Account {
    pub id: String,
    pub email: String,
    pub name: String,
    pub color: String,
    pub imap_host: String,
    pub imap_port: u16,
    pub imap_security: String,
    pub smtp_host: String,
    pub smtp_port: u16,
    pub smtp_security: String,
    pub username: String,
    pub auth: String,
    pub oauth_provider: String,
    pub signature: String,
    pub position: i64,
    pub allow_insecure: bool,
}

impl Account {
    pub fn from_row(r: &Row) -> rusqlite::Result<Self> {
        Ok(Account {
            id: r.get("id")?,
            email: r.get("email")?,
            name: r.get("name")?,
            color: r.get("color")?,
            imap_host: r.get("imap_host")?,
            imap_port: r.get("imap_port")?,
            imap_security: r.get("imap_security")?,
            smtp_host: r.get("smtp_host")?,
            smtp_port: r.get("smtp_port")?,
            smtp_security: r.get("smtp_security")?,
            username: r.get("username")?,
            auth: r.get("auth")?,
            oauth_provider: r.get("oauth_provider")?,
            signature: r.get("signature")?,
            position: r.get("position")?,
            allow_insecure: r.get("allow_insecure")?,
        })
    }
}

impl Db {
    pub fn accounts(&self) -> Result<Vec<Account>> {
        self.with(|c| {
            let mut s = c.prepare("SELECT * FROM accounts ORDER BY position, created_at")?;
            let v = s.query_map([], Account::from_row)?.collect::<rusqlite::Result<Vec<_>>>();
            v
        })
    }
    pub fn account(&self, id: &str) -> Result<Account> {
        self.with(|c| c.query_row("SELECT * FROM accounts WHERE id=?1", [id], Account::from_row))
            .map_err(|_| crate::error::AppError(format!("Unknown account {id}")))
    }
    pub fn save_account(&self, a: &Account) -> Result<()> {
        self.with(|c| {
            c.execute(
                "INSERT INTO accounts(id,email,name,color,imap_host,imap_port,imap_security,smtp_host,smtp_port,smtp_security,username,auth,oauth_provider,signature,position,created_at,allow_insecure)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)
                 ON CONFLICT(id) DO UPDATE SET email=excluded.email,name=excluded.name,color=excluded.color,imap_host=excluded.imap_host,
                 imap_port=excluded.imap_port,imap_security=excluded.imap_security,smtp_host=excluded.smtp_host,smtp_port=excluded.smtp_port,
                 smtp_security=excluded.smtp_security,username=excluded.username,auth=excluded.auth,oauth_provider=excluded.oauth_provider,
                 signature=excluded.signature,position=excluded.position,allow_insecure=excluded.allow_insecure",
                rusqlite::params![
                    a.id, a.email, a.name, a.color, a.imap_host, a.imap_port, a.imap_security, a.smtp_host, a.smtp_port,
                    a.smtp_security, a.username, a.auth, a.oauth_provider, a.signature, a.position, now(), a.allow_insecure
                ],
            )
            .map(|_| ())
        })
    }
    pub fn delete_account(&self, id: &str) -> Result<()> {
        self.with(|c| {
            c.execute("DELETE FROM attachments WHERE message_id IN (SELECT id FROM messages WHERE account_id=?1)", [id])?;
            c.execute("DELETE FROM messages WHERE account_id=?1", [id])?;
            c.execute("DELETE FROM folders WHERE account_id=?1", [id])?;
            c.execute("DELETE FROM events WHERE account_id=?1", [id])?;
            c.execute("DELETE FROM calendars WHERE account_id=?1", [id])?;
            c.execute("DELETE FROM tasks WHERE account_id=?1", [id])?;
            c.execute("DELETE FROM task_lists WHERE account_id=?1", [id])?;
            c.execute("DELETE FROM outbox WHERE account_id=?1", [id])?;
            c.execute("DELETE FROM accounts WHERE id=?1", [id])?;
            Ok(())
        })
    }
}

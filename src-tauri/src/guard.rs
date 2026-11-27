//! Path and account guards. The webview is treated as untrusted: it may only name files that were chosen
//! through a native dialog or drop (granted), that the app wrote itself (written), or that live in the
//! app's own attachment cache.
use crate::db::Account;
use crate::error::{err, Result};
use crate::mail::smtp::Outgoing;
use crate::state::Inner;
use std::path::{Path, PathBuf};

pub fn attach_dir() -> PathBuf {
    std::env::temp_dir().join("daddymail-attachments")
}

fn canon(p: &Path) -> PathBuf {
    std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf())
}

fn in_attach_dir(p: &Path) -> bool {
    let d = attach_dir();
    let _ = std::fs::create_dir_all(&d);
    canon(p).starts_with(canon(&d))
}

impl Inner {
    pub fn grant(&self, p: PathBuf) {
        self.grants.lock().unwrap_or_else(|e| e.into_inner()).insert(canon(&p));
    }

    pub fn remember_written(&self, p: PathBuf) {
        self.written.lock().unwrap_or_else(|e| e.into_inner()).insert(canon(&p));
    }

    /// May the app read this file into an outgoing message?
    pub fn may_read(&self, path: &str) -> bool {
        let p = Path::new(path);
        in_attach_dir(p) || self.grants.lock().unwrap_or_else(|e| e.into_inner()).contains(&canon(p))
    }

    /// May the app open or reveal this file in the system file manager / default app?
    pub fn may_open(&self, path: &str) -> bool {
        let p = Path::new(path);
        self.may_read(path) || self.written.lock().unwrap_or_else(|e| e.into_inner()).contains(&canon(p))
    }
}

pub fn check_outgoing(st: &Inner, o: &Outgoing) -> Result<()> {
    for a in &o.attachments {
        if let Some(p) = &a.path {
            if !st.may_read(p) {
                return err(format!("Attachment \"{}\" was not chosen through the file picker.", a.filename));
            }
        }
    }
    Ok(())
}

fn host_ok(h: &str) -> bool {
    !h.is_empty() && h.len() <= 253 && h.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']'))
}

/// Server settings come from the webview; refuse anything that would downgrade or mangle the connection.
pub fn validate_account(a: &Account) -> Result<()> {
    for (label, sec) in [("IMAP", a.imap_security.as_str()), ("SMTP", a.smtp_security.as_str())] {
        if !matches!(sec, "ssl" | "starttls") {
            return err(format!("{label} security must be SSL/TLS or STARTTLS. Unencrypted connections are not allowed."));
        }
    }
    if !host_ok(&a.imap_host) || !host_ok(&a.smtp_host) {
        return err("Server host names may only contain letters, digits, dots and dashes.");
    }
    if a.imap_port == 0 || a.smtp_port == 0 {
        return err("Server ports must be between 1 and 65535.");
    }
    Ok(())
}

use crate::db::{Account, Db};
use crate::error::Result;
use crate::mail::imap::Slot;
use crate::oauth::TokenCache;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::AppHandle;

pub struct Inner {
    pub db: Db,
    pub http: reqwest::Client,
    pub tokens: TokenCache,
    pub app: AppHandle,
    pub slots: Mutex<HashMap<String, Arc<tokio::sync::Mutex<Slot>>>>,
    pub watchers: Mutex<HashMap<String, tokio::task::JoinHandle<()>>>,
    pub grants: Mutex<HashSet<PathBuf>>,
    pub written: Mutex<HashSet<PathBuf>>,
}

pub type State = Arc<Inner>;

pub enum Cred {
    Password(String),
    OAuth(String),
}

impl Inner {
    pub fn account(&self, id: &str) -> Result<Account> {
        self.db.account(id)
    }

    pub async fn credentials(&self, a: &Account) -> Result<Cred> {
        if a.auth == "oauth" {
            let tok = crate::oauth::access_token(
                &self.db,
                &self.http,
                &self.tokens,
                &a.id,
                &a.oauth_provider,
                crate::oauth::Resource::Mail,
            )
            .await?;
            Ok(Cred::OAuth(tok))
        } else {
            let pw = crate::secrets::get(&a.id, "password")
                .ok_or_else(|| crate::error::AppError("Password missing; edit the account to re-enter it.".into()))?;
            Ok(Cred::Password(pw))
        }
    }

    pub async fn api_token(&self, a: &Account) -> Result<String> {
        if a.auth != "oauth" {
            return crate::error::err("This account does not support calendar/task sync (sign in with Google or Microsoft).");
        }
        crate::oauth::access_token(&self.db, &self.http, &self.tokens, &a.id, &a.oauth_provider, crate::oauth::Resource::Api).await
    }

    pub fn slot(&self, id: &str) -> Arc<tokio::sync::Mutex<Slot>> {
        self.slots.lock().unwrap().entry(id.to_string()).or_default().clone()
    }

    pub fn emit<S: serde::Serialize + Clone>(&self, event: &str, payload: S) {
        use tauri::Emitter;
        let _ = self.app.emit(event, payload);
    }
}

use crate::error::Result;

const SERVICE: &str = "daddymail";

#[cfg(any(windows, target_os = "macos", target_os = "ios"))]
mod store {
    use super::*;

    fn entry(account: &str, kind: &str) -> Result<keyring::Entry> {
        Ok(keyring::Entry::new(SERVICE, &format!("{account}:{kind}"))?)
    }

    pub fn set(account: &str, kind: &str, value: &str) -> Result<()> {
        Ok(entry(account, kind)?.set_password(value)?)
    }

    pub fn get(account: &str, kind: &str) -> Option<String> {
        entry(account, kind).ok()?.get_password().ok()
    }

    pub fn delete(account: &str, kind: &str) {
        if let Ok(e) = entry(account, kind) {
            let _ = e.delete_credential();
        }
    }
}

/// Android and Linux: secrets live in a JSON file inside the app's private data directory.
/// On Android that directory is sandboxed to the app (other apps cannot read it) and protected
/// by file-based encryption; swap this module for a Keystore-backed store to add hardware protection.
#[cfg(not(any(windows, target_os = "macos", target_os = "ios")))]
mod store {
    use super::*;
    use std::collections::BTreeMap;
    use std::path::PathBuf;
    use std::sync::{Mutex, OnceLock};

    static PATH: OnceLock<PathBuf> = OnceLock::new();
    static LOCK: Mutex<()> = Mutex::new(());

    pub fn init(dir: &std::path::Path) {
        let _ = PATH.set(dir.join("secrets.json"));
    }

    fn load() -> BTreeMap<String, String> {
        PATH.get().and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    fn save(m: &BTreeMap<String, String>) -> Result<()> {
        let Some(p) = PATH.get() else { return crate::error::err("secret store not initialised") };
        let tmp = p.with_extension("tmp");
        std::fs::write(&tmp, serde_json::to_vec(m).unwrap_or_default())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
        }
        std::fs::rename(tmp, p)?;
        Ok(())
    }

    fn key(account: &str, kind: &str) -> String {
        format!("{SERVICE}/{account}:{kind}")
    }

    pub fn set(account: &str, kind: &str, value: &str) -> Result<()> {
        let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let mut m = load();
        m.insert(key(account, kind), value.to_string());
        save(&m)
    }

    pub fn get(account: &str, kind: &str) -> Option<String> {
        let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        load().get(&key(account, kind)).cloned()
    }

    pub fn delete(account: &str, kind: &str) {
        let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let mut m = load();
        if m.remove(&key(account, kind)).is_some() {
            let _ = save(&m);
        }
    }
}

pub use store::{delete, get, set};

#[cfg(not(any(windows, target_os = "macos", target_os = "ios")))]
pub use store::init;

#[cfg(any(windows, target_os = "macos", target_os = "ios"))]
pub fn init(_dir: &std::path::Path) {}

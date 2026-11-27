fn main() {
    // Embed the Google desktop OAuth client (git-ignored) so sign-in works out of the box.
    println!("cargo:rerun-if-changed=secrets/google_oauth_client.json");
    if let Ok(s) = std::fs::read_to_string("secrets/google_oauth_client.json") {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&s) {
            let c = v.get("installed").or_else(|| v.get("web")).unwrap_or(&v);
            for (key, env) in [("client_id", "DM_GOOGLE_CLIENT_ID"), ("client_secret", "DM_GOOGLE_CLIENT_SECRET")] {
                if let Some(val) = c.get(key).and_then(|x| x.as_str()) {
                    println!("cargo:rustc-env={env}={val}");
                }
            }
        }
    }
    tauri_build::build()
}

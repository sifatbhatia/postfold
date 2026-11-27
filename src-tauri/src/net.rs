use std::time::Duration;

/// Shared HTTP client. Android has no usable platform certificate verifier from native code, so it trusts the bundled Mozilla roots.
pub fn http_client() -> reqwest::Result<reqwest::Client> {
    let b = reqwest::Client::builder().user_agent("DaddyMail/0.1").timeout(Duration::from_secs(120)).connect_timeout(Duration::from_secs(10));
    #[cfg(target_os = "android")]
    let b = {
        let mut roots = rustls::RootCertStore::empty();
        roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        let cfg = rustls::ClientConfig::builder_with_provider(std::sync::Arc::new(rustls::crypto::ring::default_provider()))
            .with_safe_default_protocol_versions()
            .expect("tls versions")
            .with_root_certificates(roots)
            .with_no_client_auth();
        b.use_preconfigured_tls(cfg)
    };
    b.build()
}

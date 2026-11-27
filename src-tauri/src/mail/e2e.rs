//! End-to-end tests against a local GreenMail server (IMAPS 3993, SMTPS 3465).
//! Run: java -Dgreenmail.setup.test.all -Dgreenmail.hostname=127.0.0.1 \
//!   -Dgreenmail.users=alice:secret@example.com,bob:secret@example.com -jar greenmail.jar
//! then: cargo test e2e -- --ignored --nocapture
use super::imap::{self, msg_id};
use super::parse::Addr;
use super::smtp::{self, OutAttachment, Outgoing};
use crate::db::{self, Account};
use crate::state::Cred;
use base64::Engine;
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::{Tls, TlsParameters};
use lettre::{AsyncSmtpTransport, AsyncTransport, Tokio1Executor};

fn acct(user: &str) -> Account {
    Account {
        id: format!("t-{user}"),
        email: format!("{user}@example.com"),
        name: user.to_string(),
        imap_host: "127.0.0.1".into(),
        imap_port: 3993,
        imap_security: "ssl".into(),
        smtp_host: "127.0.0.1".into(),
        smtp_port: 3465,
        smtp_security: "ssl".into(),
        username: user.to_string(),
        auth: "password".into(),
        allow_insecure: true,
        ..Default::default()
    }
}

async fn send(from: &Account, o: &Outgoing, mid: &str) {
    let msg = smtp::build(from, o, mid, true).unwrap();
    let tls = TlsParameters::builder("127.0.0.1".into()).dangerous_accept_invalid_certs(true).dangerous_accept_invalid_hostnames(true).build().unwrap();
    let t = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous("127.0.0.1")
        .port(3465)
        .tls(Tls::Wrapper(tls))
        .credentials(Credentials::new(from.username.clone(), "secret".into()))
        .build();
    t.send(msg).await.unwrap();
}

fn addr(a: &str) -> Addr {
    Addr { name: String::new(), address: a.into() }
}

#[tokio::test]
#[ignore]
async fn e2e_idle_repeats() {
    use async_imap::extensions::idle::IdleResponse;
    let _ = rustls::crypto::ring::default_provider().install_default();
    let alice = acct("alice");
    let bob = acct("bob");
    let mut s = imap::connect(&alice, &Cred::Password("secret".into())).await.expect("connect");
    s.select("INBOX").await.unwrap();
    let sender = tokio::spawn(async move {
        for i in 0..3 {
            tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
            send(&bob, &Outgoing { to: vec![addr("alice@example.com")], subject: format!("idle probe {i}"), body_text: "x".into(), ..Default::default() }, &format!("<idle{i}-{}@example.com>", uuid::Uuid::new_v4())).await;
        }
    });
    let mut wakes = 0;
    for round in 0..3 {
        let mut h = s.idle();
        h.init().await.unwrap();
        let (fut, stop) = h.wait_with_timeout(std::time::Duration::from_secs(8));
        let r = fut.await.unwrap();
        drop(stop);
        let kind = match &r {
            IdleResponse::NewData(_) => {
                wakes += 1;
                "new"
            }
            IdleResponse::Timeout => "timeout",
            IdleResponse::ManualInterrupt => "interrupt",
        };
        println!("round {round}: {kind}");
        s = h.done().await.unwrap();
    }
    sender.await.unwrap();
    assert_eq!(wakes, 3, "every IDLE round should be woken by the new message");
}

#[tokio::test]
#[ignore]
async fn e2e_imap_smtp_roundtrip() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let dir = std::env::temp_dir().join(format!("dm-e2e-{}.db", uuid::Uuid::new_v4()));
    let db = db::open(&dir).unwrap();
    let alice = acct("alice");
    let bob = acct("bob");

    let png = base64::engine::general_purpose::STANDARD.encode([137u8, 80, 78, 71, 13, 10, 26, 10]);
    send(&bob, &Outgoing { to: vec![addr("alice@example.com")], subject: "Invoice INV-0148".into(), body_text: "Please pay the invoice by Friday. Can you send the W-9?".into(), body_html: "<p>Please pay the <b>invoice</b> by Friday.</p>".into(), attachments: vec![OutAttachment { filename: "w9.png".into(), mime: "image/png".into(), data: Some(png), path: None }], ..Default::default() }, "<m1@example.com>").await;
    send(&bob, &Outgoing { to: vec![addr("alice@example.com")], subject: "Thursday demo".into(), body_text: "Can we schedule a demo on Thursday?".into(), ..Default::default() }, "<m2@example.com>").await;
    send(&bob, &Outgoing { to: vec![addr("alice@example.com")], subject: "Re: Thursday demo".into(), body_text: "Following up, thursday works?".into(), in_reply_to: "<m2@example.com>".into(), references: "<m2@example.com>".into(), ..Default::default() }, "<m3@example.com>").await;
    send(&bob, &Outgoing { to: vec![addr("alice@example.com")], subject: "Weekly newsletter".into(), body_text: "Read our digest. Unsubscribe anytime.".into(), ..Default::default() }, "<m4@example.com>").await;
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;

    let mut s = imap::connect(&alice, &Cred::Password("secret".into())).await.expect("connect");
    imap::sync_folders(&mut s, &db, &alice.id).await.expect("folders");
    let r = imap::sync_folder(&mut s, &db, &alice.id, "INBOX", 100).await.expect("sync inbox");
    println!("added={} new_unread={}", r.added, r.new_unread.len());
    assert!(r.added >= 4);

    let rows: Vec<(String, String, String, String, i64, String)> = db
        .with(|c| {
            let mut q = c.prepare("SELECT subject, thread_id, tag, action, has_attach, snippet FROM messages ORDER BY uid")?;
            let v = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))?.collect::<rusqlite::Result<Vec<_>>>();
            v
        })
        .unwrap();
    for r in &rows {
        println!("{r:?}");
    }
    let by = |s: &str| rows.iter().find(|r| r.0 == s).unwrap().clone();
    assert_eq!(by("Thursday demo").1, by("Re: Thursday demo").1, "reply must share thread id");
    assert_ne!(by("Thursday demo").1, by("Invoice INV-0148").1);
    assert_eq!(by("Invoice INV-0148").2, "Finance");
    assert_eq!(by("Invoice INV-0148").4, 1, "attachment flag");
    assert!(by("Invoice INV-0148").3.contains("W-9"), "action chip: {}", by("Invoice INV-0148").3);
    assert!(by("Thursday demo").3.contains("time"), "action: {}", by("Thursday demo").3);
    assert!(by("Weekly newsletter").3.is_empty());

    // flags round trip
    let uid: u32 = db.with(|c| c.query_row("SELECT uid FROM messages WHERE subject='Thursday demo'", [], |r| r.get(0))).unwrap();
    imap::set_flag(&mut s, "INBOX", &[uid], "\\Seen", true).await.unwrap();
    imap::set_flag(&mut s, "INBOX", &[uid], "\\Flagged", true).await.unwrap();
    imap::sync_folder(&mut s, &db, &alice.id, "INBOX", 100).await.unwrap();
    let (seen, flagged): (bool, bool) = db.with(|c| c.query_row("SELECT seen, flagged FROM messages WHERE uid=?1", [uid], |r| Ok((r.get(0)?, r.get(1)?)))).unwrap();
    assert!(seen && flagged, "flags synced from server");

    // attachment download
    let inv: u32 = db.with(|c| c.query_row("SELECT uid FROM messages WHERE subject='Invoice INV-0148'", [], |r| r.get(0))).unwrap();
    let raw = imap::fetch_raw(&mut s, "INBOX", inv).await.unwrap();
    let (name, mime, bytes) = super::parse::attachment_bytes(&raw, 0).unwrap();
    assert_eq!((name.as_str(), mime.as_str(), bytes.len()), ("w9.png", "image/png", 8));

    // move to a created folder
    let _ = s.create("Archive").await;
    imap::sync_folders(&mut s, &db, &alice.id).await.unwrap();
    imap::move_to(&mut s, "INBOX", &[inv], "Archive").await.unwrap();
    imap::sync_folder(&mut s, &db, &alice.id, "INBOX", 100).await.unwrap();
    let left: i64 = db.with(|c| c.query_row("SELECT COUNT(*) FROM messages WHERE id=?1", [msg_id(&alice.id, "INBOX", inv)], |r| r.get(0))).unwrap();
    assert_eq!(left, 0, "moved message removed from inbox");
    imap::sync_folder(&mut s, &db, &alice.id, "Archive", 100).await.unwrap();
    let in_arch: i64 = db.with(|c| c.query_row("SELECT COUNT(*) FROM messages WHERE folder='Archive' AND subject='Invoice INV-0148'", [], |r| r.get(0))).unwrap();
    assert_eq!(in_arch, 1);

    // delete (expunge)
    let news: u32 = db.with(|c| c.query_row("SELECT uid FROM messages WHERE subject='Weekly newsletter'", [], |r| r.get(0))).unwrap();
    imap::expunge_uids(&mut s, "INBOX", &[news]).await.unwrap();
    imap::sync_folder(&mut s, &db, &alice.id, "INBOX", 100).await.unwrap();
    let gone: i64 = db.with(|c| c.query_row("SELECT COUNT(*) FROM messages WHERE subject='Weekly newsletter'", [], |r| r.get(0))).unwrap();
    assert_eq!(gone, 0);

    // append (draft) round trip
    let msg = smtp::build(&alice, &Outgoing { to: vec![addr("bob@example.com")], subject: "My draft".into(), body_text: "draft body".into(), ..Default::default() }, "<d1@example.com>", false).unwrap();
    imap::append(&mut s, "INBOX", Some("(\\Draft \\Seen)"), &msg.formatted()).await.unwrap();
    imap::sync_folder(&mut s, &db, &alice.id, "INBOX", 100).await.unwrap();
    let d: (bool, String) = db.with(|c| c.query_row("SELECT draft, message_id FROM messages WHERE subject='My draft'", [], |r| Ok((r.get(0)?, r.get(1)?)))).unwrap();
    assert!(d.0);
    assert_eq!(d.1, "d1@example.com");
    println!("E2E OK");
}

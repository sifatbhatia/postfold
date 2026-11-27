use super::parse::Addr;
use crate::db::Account;
use crate::error::{err, Result};
use crate::state::{Cred, Inner};
use base64::{engine::general_purpose::STANDARD, Engine};
use lettre::message::header::{ContentType, InReplyTo, References};
use lettre::message::{Attachment, Mailbox, MultiPart, SinglePart};
use lettre::transport::smtp::authentication::{Credentials, Mechanism};
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct OutAttachment {
    pub filename: String,
    pub mime: String,
    pub path: Option<String>,
    pub data: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Outgoing {
    pub account_id: String,
    pub to: Vec<Addr>,
    pub cc: Vec<Addr>,
    pub bcc: Vec<Addr>,
    pub subject: String,
    pub body_text: String,
    pub body_html: String,
    pub in_reply_to: String,
    pub references: String,
    pub attachments: Vec<OutAttachment>,
    pub draft_id: Option<String>,
}

fn mailbox(a: &Addr) -> Result<Mailbox> {
    let addr: lettre::Address = a.address.trim().parse().map_err(|_| crate::error::AppError(format!("Invalid address: {}", a.address)))?;
    Ok(Mailbox::new(if a.name.is_empty() { None } else { Some(a.name.clone()) }, addr))
}

pub fn build(acct: &Account, o: &Outgoing, message_id: &str, require_rcpt: bool) -> Result<Message> {
    if require_rcpt && o.to.is_empty() && o.cc.is_empty() && o.bcc.is_empty() {
        return err("Add at least one recipient");
    }
    let mut b = Message::builder()
        .from(mailbox(&Addr { name: acct.name.clone(), address: acct.email.clone() })?)
        .message_id(Some(format!("<{}>", message_id.trim_matches(['<', '>']))))
        .subject(o.subject.clone());
    if !require_rcpt && o.to.is_empty() && o.cc.is_empty() && o.bcc.is_empty() {
        let me: lettre::Address = acct.email.parse()?;
        b = b.envelope(lettre::address::Envelope::new(Some(me.clone()), vec![me])?);
    }
    for a in &o.to {
        b = b.to(mailbox(a)?);
    }
    for a in &o.cc {
        b = b.cc(mailbox(a)?);
    }
    for a in &o.bcc {
        b = b.bcc(mailbox(a)?);
    }
    if !o.in_reply_to.is_empty() {
        b = b.header(InReplyTo::from(o.in_reply_to.clone()));
    }
    if !o.references.is_empty() {
        b = b.header(References::from(o.references.clone()));
    }
    let text = SinglePart::plain(o.body_text.clone());
    let body = if o.body_html.trim().is_empty() {
        MultiPart::mixed().singlepart(text)
    } else {
        MultiPart::alternative().singlepart(text).singlepart(SinglePart::html(o.body_html.clone()))
    };
    let mut mixed = if o.attachments.is_empty() { body } else { MultiPart::mixed().multipart(body) };
    for at in &o.attachments {
        let bytes = if let Some(p) = &at.path {
            std::fs::read(p)?
        } else if let Some(d) = &at.data {
            STANDARD.decode(d)?
        } else {
            continue;
        };
        let ct = ContentType::parse(if at.mime.is_empty() { "application/octet-stream" } else { &at.mime })
            .unwrap_or_else(|_| ContentType::parse("application/octet-stream").unwrap());
        mixed = mixed.singlepart(Attachment::new(at.filename.clone()).body(bytes, ct));
    }
    Ok(b.multipart(mixed)?)
}

impl Inner {
    pub async fn smtp_send(&self, acct: &Account, msg: Message) -> Result<()> {
        let cred = self.credentials(acct).await?;
        let user = if acct.username.is_empty() { acct.email.clone() } else { acct.username.clone() };
        let tls = lettre::transport::smtp::client::TlsParameters::builder(acct.smtp_host.clone())
            .dangerous_accept_invalid_certs(acct.allow_insecure)
            .dangerous_accept_invalid_hostnames(acct.allow_insecure)
            .build()?;
        use lettre::transport::smtp::client::Tls;
        let builder = match acct.smtp_security.as_str() {
            "ssl" => AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(&acct.smtp_host).tls(Tls::Wrapper(tls)),
            "starttls" => AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(&acct.smtp_host).tls(Tls::Required(tls)),
            other => return crate::error::err(format!("Unsupported SMTP security mode \"{other}\". Use SSL/TLS or STARTTLS; unencrypted SMTP is not allowed.")),
        }
        .port(acct.smtp_port)
        .timeout(Some(std::time::Duration::from_secs(60)));
        let builder = match cred {
            Cred::Password(pw) => builder.credentials(Credentials::new(user, pw)),
            Cred::OAuth(tok) => builder.credentials(Credentials::new(acct.email.clone(), tok)).authentication(vec![Mechanism::Xoauth2]),
        };
        builder.build().send(msg).await.map_err(|e| crate::error::AppError(format!("Send failed: {e}")))?;
        Ok(())
    }
}

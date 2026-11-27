use base64::{engine::general_purpose::STANDARD, Engine};
use mail_parser::{MessageParser, MimeHeaders, PartType};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Addr {
    pub name: String,
    pub address: String,
}

pub struct AttInfo {
    pub filename: String,
    pub mime: String,
    pub size: usize,
    pub content_id: String,
    pub inline: bool,
}

#[derive(Default)]
pub struct Parsed {
    pub message_id: String,
    pub in_reply_to: String,
    pub refs: String,
    pub subject: String,
    pub from: Addr,
    pub to: Vec<Addr>,
    pub cc: Vec<Addr>,
    pub reply_to: String,
    pub date: i64,
    pub snippet: String,
    pub body_text: String,
    pub body_html: String,
    pub attachments: Vec<AttInfo>,
    pub list_unsub: String,
}

fn addrs(a: Option<&mail_parser::Address>) -> Vec<Addr> {
    a.map(|a| {
        a.iter()
            .filter_map(|x| {
                let address = x.address.as_ref()?.to_string();
                Some(Addr { name: x.name.as_deref().unwrap_or("").to_string(), address })
            })
            .collect()
    })
    .unwrap_or_default()
}

fn text_list(h: &mail_parser::HeaderValue) -> Vec<String> {
    match h {
        mail_parser::HeaderValue::Text(t) => vec![t.to_string()],
        mail_parser::HeaderValue::TextList(l) => l.iter().map(|s| s.to_string()).collect(),
        _ => vec![],
    }
}

pub fn make_snippet(text: &str) -> String {
    let mut out = String::new();
    for line in text.lines() {
        let l = line.trim();
        if l.is_empty() || l.starts_with('>') {
            continue;
        }
        if l.starts_with("On ") && l.ends_with("wrote:") {
            break;
        }
        out.push_str(l);
        out.push(' ');
        if out.len() > 400 {
            break;
        }
    }
    let collapsed = out.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(200).collect()
}

pub fn parse(raw: &[u8], fallback_date: i64, resolve_cid: bool) -> Option<Parsed> {
    let msg = MessageParser::default().parse(raw)?;
    let from = addrs(msg.from()).into_iter().next().unwrap_or_default();
    let refs = text_list(msg.references()).join(" ");
    let in_reply_to = text_list(msg.in_reply_to()).into_iter().next().unwrap_or_default();
    let body_text = msg.body_text(0).map(|c| c.to_string()).unwrap_or_default();
    let mut body_html = msg.body_html(0).map(|c| c.to_string()).unwrap_or_default();
    let is_real_html = msg
        .parts
        .iter()
        .any(|p| matches!(p.body, PartType::Html(_)));
    if !is_real_html {
        body_html.clear();
    }

    let mut attachments = Vec::new();
    let mut cids: Vec<(String, String, Vec<u8>)> = Vec::new();
    for p in msg.attachments() {
        let ct = p.content_type();
        let mime = ct
            .map(|c| format!("{}/{}", c.ctype(), c.subtype().unwrap_or("octet-stream")))
            .unwrap_or_else(|| "application/octet-stream".into());
        let content_id = p.content_id().map(|c| c.trim_matches(['<', '>']).to_string()).unwrap_or_default();
        let disp_inline = p
            .content_disposition()
            .map(|d| d.ctype().eq_ignore_ascii_case("inline"))
            .unwrap_or(false);
        let inline = !content_id.is_empty() && (disp_inline || mime.starts_with("image/"));
        let filename = p.attachment_name().map(str::to_string).unwrap_or_else(|| {
            if matches!(p.body, PartType::Message(_)) {
                "message.eml".into()
            } else {
                "attachment".into()
            }
        });
        let size = p.len();
        if resolve_cid && inline && mime.starts_with("image/") && size < 3_000_000 {
            cids.push((content_id.clone(), mime.clone(), p.contents().to_vec()));
        }
        attachments.push(AttInfo { filename, mime, size, content_id, inline });
    }
    for (cid, mime, data) in cids {
        let uri = format!("data:{mime};base64,{}", STANDARD.encode(data));
        body_html = body_html.replace(&format!("cid:{cid}"), &uri);
    }

    let snippet_src = if body_text.trim().is_empty() { String::new() } else { body_text.clone() };
    Some(Parsed {
        message_id: msg.message_id().unwrap_or("").to_string(),
        in_reply_to,
        refs,
        subject: msg.subject().unwrap_or("").to_string(),
        from,
        to: addrs(msg.to()),
        cc: addrs(msg.cc()),
        reply_to: addrs(msg.reply_to()).into_iter().next().map(|a| a.address).unwrap_or_default(),
        date: msg.date().map(|d| d.to_timestamp()).filter(|t| *t > 0).unwrap_or(fallback_date),
        snippet: make_snippet(&snippet_src),
        body_text,
        body_html,
        attachments,
        list_unsub: msg.header_raw("List-Unsubscribe").unwrap_or("").trim().to_string(),
    })
}

pub fn attachment_bytes(raw: &[u8], idx: usize) -> Option<(String, String, Vec<u8>)> {
    let msg = MessageParser::default().parse(raw)?;
    let p = msg.attachments().nth(idx)?;
    let mime = p
        .content_type()
        .map(|c| format!("{}/{}", c.ctype(), c.subtype().unwrap_or("octet-stream")))
        .unwrap_or_else(|| "application/octet-stream".into());
    let name = p.attachment_name().unwrap_or("attachment").to_string();
    Some((name, mime, p.contents().to_vec()))
}

pub fn thread_id(p: &Parsed, fallback: &str) -> String {
    if let Some(first) = p.refs.split_whitespace().next() {
        return first.to_string();
    }
    if !p.in_reply_to.is_empty() {
        return p.in_reply_to.clone();
    }
    if !p.message_id.is_empty() {
        return p.message_id.clone();
    }
    fallback.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    const MSG: &[u8] = b"From: Dana Ortiz <dana@bigco.com>\r\nTo: a@x.com, B <b@x.com>\r\nSubject: Re: Demo\r\nMessage-ID: <m3@x.com>\r\nIn-Reply-To: <m2@x.com>\r\nReferences: <m1@x.com> <m2@x.com>\r\nDate: Thu, 26 Nov 2026 09:41:00 +0000\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nSounds good.\r\n\r\nOn Wed, X wrote:\r\n> old text\r\n";

    #[test]
    fn parses_headers_and_threads_on_first_reference() {
        let p = parse(MSG, 0, true).unwrap();
        assert_eq!(p.from.address, "dana@bigco.com");
        assert_eq!(p.from.name, "Dana Ortiz");
        assert_eq!(p.to.len(), 2);
        assert_eq!(p.subject, "Re: Demo");
        assert_eq!(thread_id(&p, "fallback"), "m1@x.com");
        assert_eq!(p.date, 1_795_686_060);
    }

    #[test]
    fn snippet_skips_quotes() {
        assert_eq!(make_snippet("Hello there\n> quoted\n\nOn Mon, X wrote:\n> more"), "Hello there");
    }
}

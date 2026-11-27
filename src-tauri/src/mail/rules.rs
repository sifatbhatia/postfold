use crate::db::Db;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TagRule {
    pub name: String,
    pub color: String,
    #[serde(default)]
    pub senders: Vec<String>,
    #[serde(default)]
    pub keywords: Vec<String>,
}

pub fn default_tags() -> Vec<TagRule> {
    let t = |n: &str, c: &str, s: &[&str], k: &[&str]| TagRule {
        name: n.into(),
        color: c.into(),
        senders: s.iter().map(|x| x.to_string()).collect(),
        keywords: k.iter().map(|x| x.to_string()).collect(),
    };
    vec![
        t("Finance", "#3b82f6", &["stripe", "paypal", "quickbooks", "bank"], &["invoice", "receipt", "payment", "transaction", "billing", "statement", "w-9", "refund", "expense", "tax"]),
        t("Sales", "#f59e0b", &[], &["quote", "pricing", "seats", "trial", "contract", "renewal", "demo", "proposal", "purchase", "enterprise", "sso", "redline"]),
        t("Investors", "#8b5cf6", &[".vc", "capital", "ventures", "angel"], &["investor", "funding", "term sheet", "board", "arr", "fundraise", "cap table", "pitch"]),
        t("Team", "#10b981", &[], &["standup", "sprint", "release", "roadmap", "launch post", "retro", "onboarding", "design review"]),
        t("Press", "#ec4899", &[], &["podcast", "interview", "press", "journalist", "article", "reporter", "feature story"]),
        t("FYI", "#94a3b8", &["noreply", "no-reply", "newsletter", "notifications", "donotreply", "mailer"], &["unsubscribe", "newsletter", "digest", "weekly update"]),
    ]
}

pub fn load_tags(db: &Db) -> Vec<TagRule> {
    db.get_setting("tags")
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(default_tags)
}

pub struct Classification {
    pub tag: String,
    pub action: String,
}

pub fn classify(tags: &[TagRule], from: &str, subject: &str, text: &str, list_unsub: bool, answered: bool) -> Classification {
    let from_l = from.to_lowercase();
    let subj_l = subject.to_lowercase();
    let body_l = text.chars().take(1500).collect::<String>().to_lowercase();
    let hay = format!("{subj_l} {body_l}");
    let mut tag = String::new();
    let mut best = 0;
    for t in tags {
        let mut score = 0;
        if t.senders.iter().any(|s| !s.is_empty() && from_l.contains(&s.to_lowercase())) {
            score += 4;
        }
        for k in t.keywords.iter().filter(|k| !k.is_empty()).map(|k| k.to_lowercase()) {
            if contains_word(&subj_l, &k) {
                score += 3;
            } else if contains_word(&body_l, &k) {
                score += 1;
            }
        }
        if score > best {
            best = score;
            tag = t.name.clone();
        }
    }
    if tag.is_empty() && list_unsub {
        tag = "FYI".into();
    }
    let automated = list_unsub || ["noreply", "no-reply", "donotreply", "notifications@"].iter().any(|k| from_l.contains(k));
    let action = if answered || automated || tag == "FYI" { String::new() } else { suggest_action(&hay) };
    Classification { tag, action }
}

fn contains_word(hay: &str, w: &str) -> bool {
    let mut start = 0;
    while let Some(pos) = hay[start..].find(w) {
        let s = start + pos;
        let e = s + w.len();
        let before = hay[..s].chars().next_back().map(|c| !c.is_alphanumeric()).unwrap_or(true);
        let after = hay[e..].chars().next().map(|c| !c.is_alphanumeric()).unwrap_or(true);
        if before && after {
            return true;
        }
        start = e;
        if start >= hay.len() {
            break;
        }
    }
    false
}

fn suggest_action(h: &str) -> String {
    let has = |ks: &[&str]| ks.iter().any(|k| contains_word(h, k));
    let a = if has(&["w-9", "w9"]) {
        "Send the W-9"
    } else if has(&["invoice", "payment due", "overdue"]) {
        "Pay or review invoice"
    } else if has(&["receipt"]) {
        "File the receipt"
    } else if has(&["contract", "redline", "redlines", "agreement", "sign"]) {
        "Review the contract"
    } else if has(&["meeting", "call", "catch up", "demo", "availability", "schedule", "calendar", "time to talk"]) {
        "Propose a time"
    } else if has(&["feedback", "review", "draft", "look over", "thoughts", "intro"]) {
        "Review and reply"
    } else if h.contains('?') {
        "Reply"
    } else {
        ""
    };
    a.into()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cls(from: &str, subject: &str, body: &str, unsub: bool) -> Classification {
        classify(&default_tags(), from, subject, body, unsub, false)
    }

    #[test]
    fn subject_keywords_beat_incidental_body_words() {
        assert_eq!(cls("kai@podcast.fm", "Podcast intro", "Happy to work around your launch.", false).tag, "Press");
        assert_eq!(cls("ap@vendor.com", "Invoice INV-0148", "We need a W-9 before payment.", false).tag, "Finance");
    }

    #[test]
    fn suggests_actions_and_skips_automated_mail() {
        assert_eq!(cls("ap@vendor.com", "Invoice", "Please send the W-9.", false).action, "Send the W-9");
        assert_eq!(cls("x@y.com", "Hello", "Are you free for a call?", false).action, "Propose a time");
        assert!(cls("noreply@news.com", "Digest", "Top stories", true).action.is_empty());
        assert_eq!(cls("noreply@news.com", "Digest", "Top stories", true).tag, "FYI");
    }

    #[test]
    fn matches_whole_words_only() {
        assert!(contains_word("send the w-9 now", "w-9"));
        assert!(!contains_word("attaxation", "tax"));
    }
}

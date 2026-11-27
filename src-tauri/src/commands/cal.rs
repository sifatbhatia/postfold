use crate::db::{now, Account};
use crate::error::{err, Result};
use crate::state::State;
use chrono::{DateTime, NaiveDate, NaiveDateTime, TimeZone, Utc};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

type St<'a> = tauri::State<'a, State>;

const GCAL: &str = "https://www.googleapis.com/calendar/v3";
const GTASKS: &str = "https://tasks.googleapis.com/tasks/v1";
const GRAPH: &str = "https://graph.microsoft.com/v1.0";

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CalendarRow {
    pub id: String,
    pub account_id: String,
    pub remote_id: String,
    pub name: String,
    pub color: String,
    pub visible: bool,
    pub is_primary: bool,
    pub writable: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Attendee {
    pub email: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub status: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct EventRow {
    pub id: String,
    pub account_id: String,
    pub calendar_id: String,
    pub remote_id: String,
    pub title: String,
    pub description: String,
    pub location: String,
    pub start: i64,
    pub end: i64,
    pub all_day: bool,
    pub attendees: Vec<Attendee>,
    pub meet_url: String,
    pub status: String,
    pub add_meet: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct TaskListRow {
    pub id: String,
    pub account_id: String,
    pub remote_id: String,
    pub name: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct TaskRow {
    pub id: String,
    pub account_id: String,
    pub list_id: String,
    pub remote_id: String,
    pub title: String,
    pub notes: String,
    pub due: i64,
    pub done: bool,
    pub priority: i64,
    pub created: i64,
    pub updated: i64,
    pub source_message: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct NoteRow {
    pub id: String,
    pub title: String,
    pub body: String,
    pub pinned: bool,
    pub created: i64,
    pub updated: i64,
}

pub fn ensure_local(st: &State) -> Result<()> {
    st.db.with(|c| {
        c.execute("INSERT OR IGNORE INTO calendars(id,account_id,remote_id,name,color,visible,is_primary,writable) VALUES('local','','','My Calendar','#6366f1',1,1,1)", [])?;
        c.execute("INSERT OR IGNORE INTO task_lists(id,account_id,remote_id,name) VALUES('local','','','My Tasks')", [])?;
        Ok(())
    })
}

async fn call(st: &State, token: &str, method: reqwest::Method, url: &str, body: Option<Value>, extra: &[(&str, &str)]) -> Result<Value> {
    let mut r = st.http.request(method, url).bearer_auth(token);
    for (k, v) in extra {
        r = r.header(*k, *v);
    }
    if let Some(b) = body {
        r = r.json(&b);
    }
    let resp = r.send().await?;
    let status = resp.status();
    let text = resp.text().await?;
    if !status.is_success() {
        return err(format!("API error {status}: {}", text.chars().take(300).collect::<String>()));
    }
    Ok(if text.trim().is_empty() { Value::Null } else { serde_json::from_str(&text)? })
}

fn s(v: &Value, k: &str) -> String {
    v[k].as_str().unwrap_or("").to_string()
}

fn rfc(ts: i64) -> String {
    Utc.timestamp_opt(ts, 0).single().unwrap_or_default().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

fn parse_g_time(v: &Value) -> (i64, bool) {
    if let Some(d) = v["dateTime"].as_str() {
        return (DateTime::parse_from_rfc3339(d).map(|t| t.timestamp()).unwrap_or(0), false);
    }
    let d = v["date"].as_str().unwrap_or("");
    (NaiveDate::parse_from_str(d, "%Y-%m-%d").map(|d| d.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp()).unwrap_or(0), true)
}

fn parse_ms_time(v: &Value) -> i64 {
    let d = v["dateTime"].as_str().unwrap_or("");
    NaiveDateTime::parse_from_str(d.split('.').next().unwrap_or(""), "%Y-%m-%dT%H:%M:%S").map(|t| t.and_utc().timestamp()).unwrap_or(0)
}

fn mk_id(account: &str, remote: &str) -> String {
    format!("{account}:{remote}")
}

fn palette(i: usize) -> &'static str {
    ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6", "#6366f1"][i % 8]
}

pub async fn sync_calendars(st: &State, account_id: &str) -> Result<()> {
    let a = st.account(account_id)?;
    let token = st.api_token(&a).await?;
    let mut cals: Vec<CalendarRow> = vec![];
    if a.oauth_provider == "google" {
        let v = call(st, &token, reqwest::Method::GET, &format!("{GCAL}/users/me/calendarList"), None, &[]).await?;
        for (i, c) in v["items"].as_array().cloned().unwrap_or_default().iter().enumerate() {
            cals.push(CalendarRow {
                id: mk_id(account_id, &s(c, "id")),
                account_id: account_id.into(),
                remote_id: s(c, "id"),
                name: if s(c, "summaryOverride").is_empty() { s(c, "summary") } else { s(c, "summaryOverride") },
                color: if s(c, "backgroundColor").is_empty() { palette(i).into() } else { s(c, "backgroundColor") },
                visible: !c["selected"].as_bool().is_some_and(|x| !x),
                is_primary: c["primary"].as_bool().unwrap_or(false),
                writable: matches!(c["accessRole"].as_str(), Some("owner") | Some("writer")),
            });
        }
    } else {
        let v = call(st, &token, reqwest::Method::GET, &format!("{GRAPH}/me/calendars"), None, &[]).await?;
        for (i, c) in v["value"].as_array().cloned().unwrap_or_default().iter().enumerate() {
            cals.push(CalendarRow {
                id: mk_id(account_id, &s(c, "id")),
                account_id: account_id.into(),
                remote_id: s(c, "id"),
                name: s(c, "name"),
                color: c["hexColor"].as_str().filter(|x| !x.is_empty()).map(String::from).unwrap_or_else(|| palette(i).into()),
                visible: true,
                is_primary: c["isDefaultCalendar"].as_bool().unwrap_or(false),
                writable: c["canEdit"].as_bool().unwrap_or(true),
            });
        }
    }
    st.db.with(|c| {
        for cal in &cals {
            c.execute(
                "INSERT INTO calendars(id,account_id,remote_id,name,color,visible,is_primary,writable) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)
                 ON CONFLICT(id) DO UPDATE SET name=excluded.name, color=excluded.color, is_primary=excluded.is_primary, writable=excluded.writable",
                params![cal.id, cal.account_id, cal.remote_id, cal.name, cal.color, cal.visible, cal.is_primary, cal.writable],
            )?;
        }
        Ok(())
    })?;
    let from = now() - 45 * 86400;
    let to = now() + 240 * 86400;
    for cal in cals.iter().filter(|c| c.visible || c.is_primary) {
        if let Err(e) = sync_cal_events(st, &a, &token, cal, from, to).await {
            eprintln!("calendar {} sync failed: {}", cal.name, e.0);
        }
    }
    st.emit("calendar-changed", ());
    Ok(())
}

async fn sync_cal_events(st: &State, a: &Account, token: &str, cal: &CalendarRow, from: i64, to: i64) -> Result<()> {
    let mut out: Vec<EventRow> = vec![];
    if a.oauth_provider == "google" {
        let mut page = String::new();
        loop {
            let url = format!(
                "{GCAL}/calendars/{}/events?timeMin={}&timeMax={}&singleEvents=true&orderBy=startTime&maxResults=500{}",
                urlencoding::encode(&cal.remote_id),
                urlencoding::encode(&rfc(from)),
                urlencoding::encode(&rfc(to)),
                page
            );
            let v = call(st, token, reqwest::Method::GET, &url, None, &[]).await?;
            for e in v["items"].as_array().cloned().unwrap_or_default() {
                if s(&e, "status") == "cancelled" {
                    continue;
                }
                let (start, all_day) = parse_g_time(&e["start"]);
                let (end, _) = parse_g_time(&e["end"]);
                let attendees = e["attendees"]
                    .as_array()
                    .map(|a| a.iter().map(|x| Attendee { email: s(x, "email"), name: s(x, "displayName"), status: s(x, "responseStatus") }).collect())
                    .unwrap_or_default();
                let meet = if !s(&e, "hangoutLink").is_empty() {
                    s(&e, "hangoutLink")
                } else {
                    e["conferenceData"]["entryPoints"].as_array().and_then(|a| a.iter().find(|p| p["entryPointType"] == "video")).map(|p| s(p, "uri")).unwrap_or_default()
                };
                out.push(EventRow {
                    id: mk_id(&cal.id, &s(&e, "id")),
                    account_id: a.id.clone(),
                    calendar_id: cal.id.clone(),
                    remote_id: s(&e, "id"),
                    title: if s(&e, "summary").is_empty() { "(No title)".into() } else { s(&e, "summary") },
                    description: s(&e, "description"),
                    location: s(&e, "location"),
                    start,
                    end,
                    all_day,
                    attendees,
                    meet_url: meet,
                    status: s(&e, "status"),
                    add_meet: false,
                });
            }
            match v["nextPageToken"].as_str() {
                Some(t) => page = format!("&pageToken={}", urlencoding::encode(t)),
                None => break,
            }
        }
    } else {
        let mut url = format!(
            "{GRAPH}/me/calendars/{}/calendarView?startDateTime={}&endDateTime={}&$top=200",
            urlencoding::encode(&cal.remote_id),
            urlencoding::encode(&rfc(from)),
            urlencoding::encode(&rfc(to))
        );
        loop {
            let v = call(st, token, reqwest::Method::GET, &url, None, &[("Prefer", "outlook.timezone=\"UTC\"")]).await?;
            for e in v["value"].as_array().cloned().unwrap_or_default() {
                if e["isCancelled"].as_bool().unwrap_or(false) {
                    continue;
                }
                let attendees = e["attendees"]
                    .as_array()
                    .map(|a| a.iter().map(|x| Attendee { email: s(&x["emailAddress"], "address"), name: s(&x["emailAddress"], "name"), status: s(&x["status"], "response") }).collect())
                    .unwrap_or_default();
                out.push(EventRow {
                    id: mk_id(&cal.id, &s(&e, "id")),
                    account_id: a.id.clone(),
                    calendar_id: cal.id.clone(),
                    remote_id: s(&e, "id"),
                    title: if s(&e, "subject").is_empty() { "(No title)".into() } else { s(&e, "subject") },
                    description: s(&e, "bodyPreview"),
                    location: s(&e["location"], "displayName"),
                    start: parse_ms_time(&e["start"]),
                    end: parse_ms_time(&e["end"]),
                    all_day: e["isAllDay"].as_bool().unwrap_or(false),
                    attendees,
                    meet_url: s(&e["onlineMeeting"], "joinUrl"),
                    status: "confirmed".into(),
                    add_meet: false,
                });
            }
            match v["@odata.nextLink"].as_str() {
                Some(n) => url = n.to_string(),
                None => break,
            }
        }
    }
    st.db.with(|c| {
        let tx = c.unchecked_transaction()?;
        tx.execute("DELETE FROM events WHERE calendar_id=?1 AND end>=?2 AND start<=?3", params![cal.id, from, to])?;
        for e in &out {
            tx.execute(
                "INSERT OR REPLACE INTO events(id,account_id,calendar_id,remote_id,title,description,location,start,end,all_day,attendees,meet_url,status,updated)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
                params![e.id, e.account_id, e.calendar_id, e.remote_id, e.title, e.description, e.location, e.start, e.end, e.all_day, serde_json::to_string(&e.attendees).unwrap_or_default(), e.meet_url, e.status, now()],
            )?;
        }
        tx.commit()
    })
}

#[tauri::command]
pub async fn sync_calendar_account(st: St<'_>, account_id: String) -> Result<()> {
    sync_calendars(&st, &account_id).await
}

#[tauri::command]
pub async fn sync_calendar_all(st: St<'_>) -> Result<()> {
    for a in st.db.accounts()?.into_iter().filter(|a| a.auth == "oauth") {
        if let Err(e) = sync_calendars(&st, &a.id).await {
            st.emit("sync-error", format!("{} calendar: {}", a.email, e.0));
        }
    }
    Ok(())
}

#[tauri::command]
pub fn list_calendars(st: St<'_>) -> Result<Vec<CalendarRow>> {
    ensure_local(&st)?;
    st.db.with(|c| {
        let mut q = c.prepare("SELECT id,account_id,remote_id,name,color,visible,is_primary,writable FROM calendars ORDER BY account_id, is_primary DESC, name")?;
        let v = q
            .query_map([], |r| Ok(CalendarRow { id: r.get(0)?, account_id: r.get(1)?, remote_id: r.get(2)?, name: r.get(3)?, color: r.get(4)?, visible: r.get(5)?, is_primary: r.get(6)?, writable: r.get(7)? }))?
            .collect::<rusqlite::Result<Vec<_>>>();
        v
    })
}

#[tauri::command]
pub fn set_calendar_visible(st: St<'_>, id: String, visible: bool) -> Result<()> {
    st.db.with(|c| c.execute("UPDATE calendars SET visible=?2 WHERE id=?1", params![id, visible]).map(|_| ()))
}

#[tauri::command]
pub fn list_events(st: St<'_>, from: i64, to: i64) -> Result<Vec<EventRow>> {
    st.db.with(|c| {
        let mut q = c.prepare(
            "SELECT e.id,e.account_id,e.calendar_id,e.remote_id,e.title,e.description,e.location,e.start,e.end,e.all_day,e.attendees,e.meet_url,e.status
             FROM events e JOIN calendars c ON c.id=e.calendar_id WHERE c.visible=1 AND e.end>=?1 AND e.start<=?2 ORDER BY e.start",
        )?;
        let v = q
            .query_map(params![from, to], |r| {
                let at: String = r.get(10)?;
                Ok(EventRow {
                    id: r.get(0)?,
                    account_id: r.get(1)?,
                    calendar_id: r.get(2)?,
                    remote_id: r.get(3)?,
                    title: r.get(4)?,
                    description: r.get(5)?,
                    location: r.get(6)?,
                    start: r.get(7)?,
                    end: r.get(8)?,
                    all_day: r.get(9)?,
                    attendees: serde_json::from_str(&at).unwrap_or_default(),
                    meet_url: r.get(11)?,
                    status: r.get(12)?,
                    add_meet: false,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>();
        v
    })
}

fn g_time(ts: i64, all_day: bool) -> Value {
    if all_day {
        json!({ "date": Utc.timestamp_opt(ts, 0).single().unwrap_or_default().format("%Y-%m-%d").to_string() })
    } else {
        json!({ "dateTime": rfc(ts), "timeZone": "UTC" })
    }
}

fn ms_time(ts: i64) -> Value {
    json!({ "dateTime": Utc.timestamp_opt(ts, 0).single().unwrap_or_default().format("%Y-%m-%dT%H:%M:%S").to_string(), "timeZone": "UTC" })
}

#[tauri::command]
pub async fn save_event(st: St<'_>, mut event: EventRow) -> Result<EventRow> {
    ensure_local(&st)?;
    if event.calendar_id.is_empty() {
        event.calendar_id = "local".into();
    }
    if event.end <= event.start {
        event.end = event.start + if event.all_day { 86400 } else { 3600 };
    }
    let cal: CalendarRow = st
        .db
        .with(|c| c.query_row("SELECT id,account_id,remote_id,name,color,visible,is_primary,writable FROM calendars WHERE id=?1", [&event.calendar_id], |r| {
            Ok(CalendarRow { id: r.get(0)?, account_id: r.get(1)?, remote_id: r.get(2)?, name: r.get(3)?, color: r.get(4)?, visible: r.get(5)?, is_primary: r.get(6)?, writable: r.get(7)? })
        }))
        .map_err(|_| crate::error::AppError("Unknown calendar".into()))?;
    if !cal.writable {
        return err("This calendar is read-only");
    }
    event.account_id = cal.account_id.clone();
    let is_new = event.id.is_empty();
    if cal.account_id.is_empty() {
        if is_new {
            event.id = uuid::Uuid::new_v4().to_string();
        }
    } else {
        let a = st.account(&cal.account_id)?;
        let token = st.api_token(&a).await?;
        let attendees_g: Vec<Value> = event.attendees.iter().map(|x| json!({"email": x.email})).collect();
        if a.oauth_provider == "google" {
            let mut body = json!({
                "summary": event.title, "description": event.description, "location": event.location,
                "start": g_time(event.start, event.all_day), "end": g_time(event.end, event.all_day),
                "attendees": attendees_g,
            });
            if event.add_meet && is_new {
                body["conferenceData"] = json!({"createRequest": {"requestId": uuid::Uuid::new_v4().to_string(), "conferenceSolutionKey": {"type": "hangoutsMeet"}}});
            }
            let base = format!("{GCAL}/calendars/{}/events", urlencoding::encode(&cal.remote_id));
            let r = if is_new {
                call(&st, &token, reqwest::Method::POST, &format!("{base}?conferenceDataVersion=1&sendUpdates=all"), Some(body), &[]).await?
            } else {
                call(&st, &token, reqwest::Method::PATCH, &format!("{base}/{}?conferenceDataVersion=1&sendUpdates=all", urlencoding::encode(&event.remote_id)), Some(body), &[]).await?
            };
            event.remote_id = s(&r, "id");
            event.meet_url = s(&r, "hangoutLink");
        } else {
            let mut body = json!({
                "subject": event.title, "body": {"contentType": "text", "content": event.description},
                "location": {"displayName": event.location},
                "start": ms_time(event.start), "end": ms_time(event.end), "isAllDay": event.all_day,
                "attendees": event.attendees.iter().map(|x| json!({"emailAddress": {"address": x.email}, "type": "required"})).collect::<Vec<_>>(),
            });
            if event.add_meet && is_new {
                body["isOnlineMeeting"] = json!(true);
            }
            let r = if is_new {
                call(&st, &token, reqwest::Method::POST, &format!("{GRAPH}/me/calendars/{}/events", urlencoding::encode(&cal.remote_id)), Some(body), &[]).await?
            } else {
                call(&st, &token, reqwest::Method::PATCH, &format!("{GRAPH}/me/events/{}", urlencoding::encode(&event.remote_id)), Some(body), &[]).await?
            };
            event.remote_id = s(&r, "id");
            event.meet_url = s(&r["onlineMeeting"], "joinUrl");
        }
        event.id = mk_id(&cal.id, &event.remote_id);
    }
    st.db.with(|c| {
        c.execute(
            "INSERT OR REPLACE INTO events(id,account_id,calendar_id,remote_id,title,description,location,start,end,all_day,attendees,meet_url,status,updated)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
            params![event.id, event.account_id, event.calendar_id, event.remote_id, event.title, event.description, event.location, event.start, event.end, event.all_day, serde_json::to_string(&event.attendees).unwrap_or_default(), event.meet_url, "confirmed", now()],
        )
        .map(|_| ())
    })?;
    st.emit("calendar-changed", ());
    Ok(event)
}

#[tauri::command]
pub async fn delete_event(st: St<'_>, id: String) -> Result<()> {
    let ev: Option<(String, String, String)> = st.db.with(|c| c.query_row("SELECT account_id, calendar_id, remote_id FROM events WHERE id=?1", [&id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))).ok();
    if let Some((account_id, cal_id, remote)) = ev {
        if !account_id.is_empty() {
            let a = st.account(&account_id)?;
            let token = st.api_token(&a).await?;
            if a.oauth_provider == "google" {
                let cal_remote: String = st.db.with(|c| c.query_row("SELECT remote_id FROM calendars WHERE id=?1", [&cal_id], |r| r.get(0)))?;
                call(&st, &token, reqwest::Method::DELETE, &format!("{GCAL}/calendars/{}/events/{}?sendUpdates=all", urlencoding::encode(&cal_remote), urlencoding::encode(&remote)), None, &[]).await?;
            } else {
                call(&st, &token, reqwest::Method::DELETE, &format!("{GRAPH}/me/events/{}", urlencoding::encode(&remote)), None, &[]).await?;
            }
        }
    }
    st.db.with(|c| c.execute("DELETE FROM events WHERE id=?1", [&id]).map(|_| ()))?;
    st.emit("calendar-changed", ());
    Ok(())
}

#[tauri::command]
pub async fn rsvp_event(st: St<'_>, id: String, response: String) -> Result<()> {
    let (account_id, cal_id, remote, att): (String, String, String, String) = st
        .db
        .with(|c| c.query_row("SELECT account_id, calendar_id, remote_id, attendees FROM events WHERE id=?1", [&id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))))?;
    if account_id.is_empty() {
        return Ok(());
    }
    let a = st.account(&account_id)?;
    let token = st.api_token(&a).await?;
    if a.oauth_provider == "google" {
        let cal_remote: String = st.db.with(|c| c.query_row("SELECT remote_id FROM calendars WHERE id=?1", [&cal_id], |r| r.get(0)))?;
        let status = match response.as_str() {
            "accept" => "accepted",
            "decline" => "declined",
            _ => "tentative",
        };
        let mut list: Vec<Attendee> = serde_json::from_str(&att).unwrap_or_default();
        for x in list.iter_mut() {
            if x.email.eq_ignore_ascii_case(&a.email) {
                x.status = status.into();
            }
        }
        let body = json!({"attendees": list.iter().map(|x| json!({"email": x.email, "responseStatus": x.status})).collect::<Vec<_>>()});
        call(&st, &token, reqwest::Method::PATCH, &format!("{GCAL}/calendars/{}/events/{}?sendUpdates=all", urlencoding::encode(&cal_remote), urlencoding::encode(&remote)), Some(body), &[]).await?;
        st.db.with(|c| c.execute("UPDATE events SET attendees=?2 WHERE id=?1", params![id, serde_json::to_string(&list).unwrap_or_default()]).map(|_| ()))?;
    } else {
        let act = match response.as_str() {
            "accept" => "accept",
            "decline" => "decline",
            _ => "tentativelyAccept",
        };
        call(&st, &token, reqwest::Method::POST, &format!("{GRAPH}/me/events/{}/{act}", urlencoding::encode(&remote)), Some(json!({"sendResponse": true})), &[]).await?;
    }
    st.emit("calendar-changed", ());
    Ok(())
}

// ---------------- tasks ----------------

fn parse_due(s: &str) -> i64 {
    DateTime::parse_from_rfc3339(s).map(|t| t.timestamp()).unwrap_or(0)
}

pub async fn sync_tasks(st: &State, account_id: &str) -> Result<()> {
    let a = st.account(account_id)?;
    let token = st.api_token(&a).await?;
    let mut lists: Vec<TaskListRow> = vec![];
    let mut tasks: Vec<TaskRow> = vec![];
    if a.oauth_provider == "google" {
        let v = call(st, &token, reqwest::Method::GET, &format!("{GTASKS}/users/@me/lists?maxResults=100"), None, &[]).await?;
        for l in v["items"].as_array().cloned().unwrap_or_default() {
            let lid = mk_id(account_id, &s(&l, "id"));
            lists.push(TaskListRow { id: lid.clone(), account_id: account_id.into(), remote_id: s(&l, "id"), name: s(&l, "title") });
            let t = call(st, &token, reqwest::Method::GET, &format!("{GTASKS}/lists/{}/tasks?showCompleted=true&showHidden=true&maxResults=100", urlencoding::encode(&s(&l, "id"))), None, &[]).await?;
            for x in t["items"].as_array().cloned().unwrap_or_default() {
                if s(&x, "title").is_empty() && s(&x, "notes").is_empty() {
                    continue;
                }
                tasks.push(TaskRow {
                    id: mk_id(&lid, &s(&x, "id")),
                    account_id: account_id.into(),
                    list_id: lid.clone(),
                    remote_id: s(&x, "id"),
                    title: s(&x, "title"),
                    notes: s(&x, "notes"),
                    due: parse_due(&s(&x, "due")),
                    done: s(&x, "status") == "completed",
                    priority: 0,
                    created: now(),
                    updated: parse_due(&s(&x, "updated")),
                    source_message: String::new(),
                });
            }
        }
    } else {
        let v = call(st, &token, reqwest::Method::GET, &format!("{GRAPH}/me/todo/lists"), None, &[]).await?;
        for l in v["value"].as_array().cloned().unwrap_or_default() {
            let lid = mk_id(account_id, &s(&l, "id"));
            lists.push(TaskListRow { id: lid.clone(), account_id: account_id.into(), remote_id: s(&l, "id"), name: s(&l, "displayName") });
            let t = call(st, &token, reqwest::Method::GET, &format!("{GRAPH}/me/todo/lists/{}/tasks?$top=200", urlencoding::encode(&s(&l, "id"))), None, &[]).await?;
            for x in t["value"].as_array().cloned().unwrap_or_default() {
                tasks.push(TaskRow {
                    id: mk_id(&lid, &s(&x, "id")),
                    account_id: account_id.into(),
                    list_id: lid.clone(),
                    remote_id: s(&x, "id"),
                    title: s(&x, "title"),
                    notes: s(&x["body"], "content"),
                    due: if x["dueDateTime"].is_null() { 0 } else { parse_ms_time(&x["dueDateTime"]) },
                    done: s(&x, "status") == "completed",
                    priority: match x["importance"].as_str() { Some("high") => 2, Some("low") => 0, _ => 1 },
                    created: now(),
                    updated: now(),
                    source_message: String::new(),
                });
            }
        }
    }
    st.db.with(|c| {
        let tx = c.unchecked_transaction()?;
        tx.execute("DELETE FROM tasks WHERE account_id=?1", [account_id])?;
        tx.execute("DELETE FROM task_lists WHERE account_id=?1", [account_id])?;
        for l in &lists {
            tx.execute("INSERT INTO task_lists(id,account_id,remote_id,name) VALUES(?1,?2,?3,?4)", params![l.id, l.account_id, l.remote_id, l.name])?;
        }
        for t in &tasks {
            tx.execute(
                "INSERT OR REPLACE INTO tasks(id,account_id,list_id,remote_id,title,notes,due,done,priority,created,updated,source_message) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
                params![t.id, t.account_id, t.list_id, t.remote_id, t.title, t.notes, t.due, t.done, t.priority, t.created, t.updated, t.source_message],
            )?;
        }
        tx.commit()
    })?;
    st.emit("tasks-changed", ());
    Ok(())
}

#[tauri::command]
pub async fn sync_tasks_all(st: St<'_>) -> Result<()> {
    for a in st.db.accounts()?.into_iter().filter(|a| a.auth == "oauth") {
        if let Err(e) = sync_tasks(&st, &a.id).await {
            st.emit("sync-error", format!("{} tasks: {}", a.email, e.0));
        }
    }
    Ok(())
}

#[tauri::command]
pub fn list_task_lists(st: St<'_>) -> Result<Vec<TaskListRow>> {
    ensure_local(&st)?;
    st.db.with(|c| {
        let mut q = c.prepare("SELECT id,account_id,remote_id,name FROM task_lists ORDER BY account_id, name")?;
        let v = q.query_map([], |r| Ok(TaskListRow { id: r.get(0)?, account_id: r.get(1)?, remote_id: r.get(2)?, name: r.get(3)? }))?.collect::<rusqlite::Result<Vec<_>>>();
        v
    })
}

#[tauri::command]
pub fn list_tasks(st: St<'_>) -> Result<Vec<TaskRow>> {
    st.db.with(|c| {
        let mut q = c.prepare("SELECT id,account_id,list_id,remote_id,title,notes,due,done,priority,created,updated,source_message FROM tasks ORDER BY done, CASE WHEN due=0 THEN 1 ELSE 0 END, due, created DESC")?;
        let v = q
            .query_map([], |r| {
                Ok(TaskRow { id: r.get(0)?, account_id: r.get(1)?, list_id: r.get(2)?, remote_id: r.get(3)?, title: r.get(4)?, notes: r.get(5)?, due: r.get(6)?, done: r.get(7)?, priority: r.get(8)?, created: r.get(9)?, updated: r.get(10)?, source_message: r.get(11)? })
            })?
            .collect::<rusqlite::Result<Vec<_>>>();
        v
    })
}

#[tauri::command]
pub async fn save_task(st: St<'_>, mut task: TaskRow) -> Result<TaskRow> {
    ensure_local(&st)?;
    if task.list_id.is_empty() {
        task.list_id = "local".into();
    }
    let list: TaskListRow = st
        .db
        .with(|c| c.query_row("SELECT id,account_id,remote_id,name FROM task_lists WHERE id=?1", [&task.list_id], |r| Ok(TaskListRow { id: r.get(0)?, account_id: r.get(1)?, remote_id: r.get(2)?, name: r.get(3)? })))
        .map_err(|_| crate::error::AppError("Unknown task list".into()))?;
    task.account_id = list.account_id.clone();
    let is_new = task.id.is_empty();
    task.updated = now();
    if is_new {
        task.created = now();
    }
    if list.account_id.is_empty() {
        if is_new {
            task.id = uuid::Uuid::new_v4().to_string();
        }
    } else {
        let a = st.account(&list.account_id)?;
        let token = st.api_token(&a).await?;
        if a.oauth_provider == "google" {
            let mut body = json!({"title": task.title, "notes": task.notes, "status": if task.done {"completed"} else {"needsAction"}});
            if task.due > 0 {
                body["due"] = json!(rfc(task.due));
            } else if !is_new {
                body["due"] = Value::Null;
            }
            let base = format!("{GTASKS}/lists/{}/tasks", urlencoding::encode(&list.remote_id));
            let r = if is_new {
                call(&st, &token, reqwest::Method::POST, &base, Some(body), &[]).await?
            } else {
                call(&st, &token, reqwest::Method::PATCH, &format!("{base}/{}", urlencoding::encode(&task.remote_id)), Some(body), &[]).await?
            };
            task.remote_id = s(&r, "id");
        } else {
            let mut body = json!({
                "title": task.title, "body": {"content": task.notes, "contentType": "text"},
                "status": if task.done {"completed"} else {"notStarted"},
                "importance": match task.priority { 2 => "high", 0 => "low", _ => "normal" },
            });
            if task.due > 0 {
                body["dueDateTime"] = ms_time(task.due);
            }
            let base = format!("{GRAPH}/me/todo/lists/{}/tasks", urlencoding::encode(&list.remote_id));
            let r = if is_new {
                call(&st, &token, reqwest::Method::POST, &base, Some(body), &[]).await?
            } else {
                call(&st, &token, reqwest::Method::PATCH, &format!("{base}/{}", urlencoding::encode(&task.remote_id)), Some(body), &[]).await?
            };
            task.remote_id = s(&r, "id");
        }
        task.id = mk_id(&list.id, &task.remote_id);
    }
    st.db.with(|c| {
        c.execute(
            "INSERT OR REPLACE INTO tasks(id,account_id,list_id,remote_id,title,notes,due,done,priority,created,updated,source_message) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
            params![task.id, task.account_id, task.list_id, task.remote_id, task.title, task.notes, task.due, task.done, task.priority, task.created, task.updated, task.source_message],
        )
        .map(|_| ())
    })?;
    st.emit("tasks-changed", ());
    Ok(task)
}

#[tauri::command]
pub async fn delete_task(st: St<'_>, id: String) -> Result<()> {
    let t: Option<(String, String, String)> = st.db.with(|c| c.query_row("SELECT account_id, list_id, remote_id FROM tasks WHERE id=?1", [&id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))).ok();
    if let Some((account_id, list_id, remote)) = t {
        if !account_id.is_empty() {
            let a = st.account(&account_id)?;
            let token = st.api_token(&a).await?;
            let list_remote: String = st.db.with(|c| c.query_row("SELECT remote_id FROM task_lists WHERE id=?1", [&list_id], |r| r.get(0)))?;
            let url = if a.oauth_provider == "google" {
                format!("{GTASKS}/lists/{}/tasks/{}", urlencoding::encode(&list_remote), urlencoding::encode(&remote))
            } else {
                format!("{GRAPH}/me/todo/lists/{}/tasks/{}", urlencoding::encode(&list_remote), urlencoding::encode(&remote))
            };
            call(&st, &token, reqwest::Method::DELETE, &url, None, &[]).await?;
        }
    }
    st.db.with(|c| c.execute("DELETE FROM tasks WHERE id=?1", [&id]).map(|_| ()))?;
    st.emit("tasks-changed", ());
    Ok(())
}

// ---------------- notes ----------------

#[tauri::command]
pub fn list_notes(st: St<'_>) -> Result<Vec<NoteRow>> {
    st.db.with(|c| {
        let mut q = c.prepare("SELECT id,title,body,pinned,created,updated FROM notes ORDER BY pinned DESC, updated DESC")?;
        let v = q.query_map([], |r| Ok(NoteRow { id: r.get(0)?, title: r.get(1)?, body: r.get(2)?, pinned: r.get(3)?, created: r.get(4)?, updated: r.get(5)? }))?.collect::<rusqlite::Result<Vec<_>>>();
        v
    })
}

#[tauri::command]
pub fn save_note(st: St<'_>, mut note: NoteRow) -> Result<NoteRow> {
    if note.id.is_empty() {
        note.id = uuid::Uuid::new_v4().to_string();
        note.created = now();
    }
    note.updated = now();
    st.db.with(|c| {
        c.execute(
            "INSERT INTO notes(id,title,body,pinned,created,updated) VALUES(?1,?2,?3,?4,?5,?6)
             ON CONFLICT(id) DO UPDATE SET title=excluded.title, body=excluded.body, pinned=excluded.pinned, updated=excluded.updated",
            params![note.id, note.title, note.body, note.pinned, note.created, note.updated],
        )
        .map(|_| ())
    })?;
    Ok(note)
}

#[tauri::command]
pub fn delete_note(st: St<'_>, id: String) -> Result<()> {
    st.db.with(|c| c.execute("DELETE FROM notes WHERE id=?1", [&id]).map(|_| ()))
}

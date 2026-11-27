mod commands;
mod db;
mod error;
mod guard;
mod net;
mod mail;
mod oauth;
mod secrets;
mod state;

use commands::{accounts, cal, mail as mailcmd, misc};
use std::sync::Arc;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_plugin_liquid_glass::init());
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build());
    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            secrets::init(&dir);
            let db = db::open(&dir.join("daddymail.db")).map_err(|e| e.0)?;
            let st: state::State = Arc::new(state::Inner {
                db,
                http: net::http_client()?,
                tokens: Default::default(),
                app: app.handle().clone(),
                slots: Default::default(),
                watchers: Default::default(),
                grants: Default::default(),
                written: Default::default(),
            });
            for (key, val) in [("oauth.google.client_id", option_env!("DM_GOOGLE_CLIENT_ID"))] {
                if let Some(v) = val {
                    if st.db.get_setting(key).unwrap_or_default().trim().is_empty() {
                        let _ = st.db.set_setting(key, v);
                    }
                }
            }
            cal::ensure_local(&st).ok();
            app.manage(st.clone());
            tauri::async_runtime::spawn({
                let st = st.clone();
                async move {
                    for a in st.db.accounts().unwrap_or_default() {
                        mail::sync::spawn_watcher(&st, &a.id);
                    }
                    mail::sync::spawn_ticker(&st);
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            accounts::autodiscover,
            accounts::list_accounts,
            accounts::add_account,
            accounts::oauth_add_account,
            accounts::update_account,
            accounts::remove_account,
            accounts::sync_account,
            accounts::sync_all,
            mailcmd::list_threads,
            mailcmd::thread_counts,
            mailcmd::list_folders,
            mailcmd::get_thread,
            mailcmd::mark_read,
            mailcmd::mark_starred,
            mailcmd::move_messages,
            mailcmd::snooze_messages,
            mailcmd::empty_folder,
            mailcmd::create_folder,
            mailcmd::delete_folder,
            mailcmd::load_older,
            mailcmd::refresh_folder,
            mailcmd::send_mail,
            mailcmd::save_draft,
            mailcmd::discard_draft,
            mailcmd::save_attachment,
            mailcmd::save_attachment_as,
            mailcmd::pick_attachments,
            mailcmd::search_contacts,
            mailcmd::list_vips,
            mailcmd::set_vip,
            cal::sync_calendar_account,
            cal::sync_calendar_all,
            cal::list_calendars,
            cal::set_calendar_visible,
            cal::list_events,
            cal::save_event,
            cal::delete_event,
            cal::rsvp_event,
            cal::sync_tasks_all,
            cal::list_task_lists,
            cal::list_tasks,
            cal::save_task,
            cal::delete_task,
            cal::list_notes,
            cal::save_note,
            cal::delete_note,
            misc::get_settings,
            misc::set_setting,
            misc::get_tags,
            misc::set_tags,
            misc::ai_summarize,
            misc::ai_draft_reply,
            misc::ai_rewrite,
            misc::ai_enrich,
            misc::open_path,
            misc::reveal_path,
            misc::apply_native_glass,
        ])
        .on_window_event(|window, event| {
            #[cfg(desktop)]
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                if let Some(st) = window.app_handle().try_state::<state::State>() {
                    for p in paths {
                        st.grant(p.clone());
                    }
                }
            }
            #[cfg(not(desktop))]
            let _ = (window, event);
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

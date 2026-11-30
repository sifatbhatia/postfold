# PostFold

A fast, keyboard-first email client for Windows, macOS, Linux, Android and iOS with real IMAP/SMTP, plus calendar, tasks and notes.
Built with **Tauri 2** (Rust backend, the system WebView, no Electron/Chromium) and React + TypeScript + Tailwind.

## Platforms and native design

One codebase, one UI layer per platform. `lib/platform.ts` picks a design language and sets `<html data-ui>`;
`src/themes.css` re-maps the design tokens (colors, radii, fonts, motion) and styles the navigation chrome for it.

| Platform | Design language | Highlights |
| --- | --- | --- |
| Windows, Linux | Fluent 2 | Mica/Acrylic sidebar, system accent color, 4/8px radii, NavigationView selection pill, Segoe UI Variable |
| Android | Material 3 Expressive | Dynamic color generated from a seed (Settings, Theme color), spring motion, pill nav indicator, extended FAB, segmented lists, system back gesture |
| iOS, macOS | Liquid Glass | Translucent glass surfaces with specular edges, floating lens tab bar (iOS), floating inset sidebar and native vibrancy (macOS), concentric corners |

Layouts adapt at 720px (phone: bottom nav, drawer, full-screen conversations, swipe actions) and 1024px (tablet: drawer sidebar).
Settings, Appearance, Interface style previews any design language on any device.

Mobile and macOS specifics: secrets use the OS keychain on Windows, macOS and iOS; on Android and Linux they live in the app's
private data directory (swap `src-tauri/src/secrets.rs` for a Keystore-backed store to add hardware protection).

```
. .\scripts\android-env.ps1          # JDK 17 + SDK/NDK paths for this machine (Windows)
npm run android:init                 # once
npm run android:dev                  # run on the connected phone (live reload)
npm run android:build                # APK/AAB
npm run ios:init && npm run ios:dev  # macOS with Xcode only
```

CI (`.github/workflows/build.yml`) builds Windows installers, a universal macOS DMG, an Android APK and an unsigned iOS IPA.

## Features

**Mail**
- Any IMAP/SMTP provider; autodiscovery (Thunderbird autoconfig + presets for Gmail, Outlook, iCloud, Yahoo, Fastmail, ...)
- Password / app-password login and OAuth2 (XOAUTH2) for Google and Microsoft
- Push-style updates over IMAP IDLE, with a polling fallback; background sync of all folders
- Conversation threading (References / In-Reply-To), unified or per-account inbox, folders and labels
- "Mail" triage screen: Needs you / VIP / tag tabs, suggested next-step chips, per-thread tags (local rules, optional LLM)
- Read, star, archive, trash, spam, move, snooze, bulk actions, 5-second undo for destructive actions
- Full-text search (SQLite FTS5) with `from:`, `is:unread`, `is:starred`, `has:attachment`
- Composer: rich text, Cc/Bcc, autocomplete, attachments (picker + drag and drop), reply / reply-all / forward (with attachments),
  signatures, autosaved drafts (synced to the server's Drafts folder), undo send
- HTML mail rendered in a sandboxed, script-free iframe; remote images blocked until you allow them
- Desktop notifications, unsubscribe link detection, attachment open / save-as

**Calendar & tasks**
- Day / week / month views, drag-to-create, guests, RSVP, video-call links
- Google Calendar + Google Tasks and Microsoft Calendar + To Do sync (requires OAuth sign-in); local calendar/tasks always available
- Tasks from emails, quick-add with natural dates ("send invoice friday")
- Event reminders, "Up next" agenda

**Notes** stored locally.

**Other**: command palette (Ctrl+K), Gmail-style shortcuts, light/dark theme, tabs for open conversations and drafts.

## Develop

Prerequisites: Rust (MSVC toolchain), Node 20+, WebView2 (ships with Windows 11).

```
npm install
npm run tauri dev       # run the app
npm run tauri build     # NSIS + MSI installers in src-tauri/target/release/bundle
```

Tests:

```
cd src-tauri
cargo test                      # unit tests (parser, rules)
cargo test e2e -- --ignored     # end-to-end against a local GreenMail server, see below
```

End-to-end tests need a test IMAP/SMTP server:

```
java -Dgreenmail.setup.test.all -Dgreenmail.hostname=127.0.0.1 ^
  -Dgreenmail.users=alice:secret@example.com,bob:secret@example.com -jar greenmail-standalone.jar
```

(restart it between runs for a clean mailbox; TLS is self-signed so tests use the "accept invalid certificates" option.)

## OAuth setup (Gmail / Outlook sign-in and calendar sync)

PostFold uses *your own* OAuth app, so no third party ever sees your mail. See **Settings > Integrations** for the exact steps.

- Google: create a Desktop OAuth client, enable Gmail/Calendar/Tasks APIs.
- Microsoft: register an app (personal + work accounts), platform "Mobile and desktop" with redirect `http://localhost`,
  delegated permissions `IMAP.AccessAsUser.All`, `SMTP.Send`, `Calendars.ReadWrite`, `Tasks.ReadWrite`, `offline_access`.

Without OAuth you can still use Gmail/Outlook with an app password, but calendar/task sync is then unavailable (local only).

## AI (optional)

Settings > AI accepts any OpenAI-compatible endpoint (OpenAI, Anthropic's compatible API, Ollama...). It powers suggested-action
chips, thread summaries, reply drafting and rewriting. Without it everything works with local keyword rules (Settings > Tags & triage).

## Architecture

```
src-tauri/src
  db.rs            SQLite schema + accounts (FTS5 index for search)
  secrets.rs       Windows Credential Manager (passwords, refresh tokens)
  oauth.rs         PKCE loopback flow, token refresh (per-resource for Microsoft)
  mail/imap.rs     TLS connect, XOAUTH2, folder + message sync, flag/move/expunge/append
  mail/sync.rs     background sync, IDLE watchers, snooze ticker, notifications
  mail/smtp.rs     message building (lettre) and sending
  mail/parse.rs    MIME parsing, snippets, thread ids
  mail/rules.rs    tagging + suggested actions
  commands/*       Tauri commands (accounts, mail, calendar/tasks/notes, settings/AI)
src
  lib/             API types, zustand store, actions (undo), reply builder
  components/      MailView, ThreadView, Composer, CalendarView, TasksView, ...
```

On Windows, PostFold stores its SQLite data in `%APPDATA%\com.postfold.app\postfold.db`; credentials are stored separately.
The PostFold rename does not automatically migrate DaddyMail data or credentials. Keep the old app and its data until you have
verified everything you need is available in PostFold. On Windows, the old database is under
`%APPDATA%\com.daddymail.app\daddymail.db` and may have accompanying SQLite WAL files.

# DaddyMail agent notes

- Stack: Tauri 2 + Rust (src-tauri) and React 19 / TypeScript / Tailwind 4 (src). Windows target, no Electron.
- Dev: `npm run tauri dev`. Typecheck: `npx tsc --noEmit`. Rust: `cd src-tauri && cargo check` / `cargo test`.
- Full-stack tests: start GreenMail (see README) then `cargo test e2e -- --ignored --nocapture`. Restart GreenMail between runs.
- To drive the real UI for testing, run with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` and use CDP.
- Errors: `AppError` has no `Display`; print with `e.0`. Tauri commands return `error::Result<T>`.
- IMAP: use `Inner::with_imap(account_id, |s| Box::pin(async move {...}))`; use the `"<id>#bg"` key for background work so user actions
  never queue behind a full sync. Capture owned `Arc` clones in the closure, not borrows.
- `mail-parser` is pinned to 0.11 (1.x has a different API). `keyring` is pinned to 3.x.
- Destructive mail actions go through `lib/actions.ts::deferAction` (5s undo window) before hitting the server.

## Mobile / cross-platform (Nov 2026)

- Android toolchain: `scripts/android-env.ps1` sets JAVA_HOME/ANDROID_HOME/NDK_HOME. adb lives in `%LOCALAPPDATA%\Android\Sdk\platform-tools` (not on PATH in bash — export it).
- Debug the phone webview: `adb forward tcp:9223 localabstract:webview_devtools_remote_<pid>` then `node tools/cdp.mjs eval "<js>"` / `shot out.png` with `CDP_PORT=9223`. Chrome browser tabs: forward `tcp:9224 localabstract:chrome_devtools_remote`.
- Node 22+ has built-in WebSocket — never `import ws` in tools.
- CRITICAL CSS: custom component classes (`.icon-btn`, `.btn`, …) MUST stay inside `@layer components` in src/index.css. Unlayered styles beat ALL Tailwind utilities in v4 — this once broke every `hidden`/`max-md:` override app-wide and made mobile look "sloppy" (duplicate icons, window controls on Android). If utilities mysteriously don't apply, check layering first.
- `themes.css` is intentionally unlayered (design-language overrides should win).
- Tailwind v4 writes modern range media queries (`@media not all and (width>=719px)`); Android WebView 159 handles them fine. Test with real elements — matchMedia correctness ≠ rule correctness.
- Never run naive multi-pair sed/python replacements over .tsx files — a one-pair array collapses to single-char substitution and corrupts the file (happened 3x). Files repaired with `scripts/repair.mjs` may have odd wording — CalendarView/UpNext/MailView/api.ts were repaired this way.
- The project is NOT a git repo. Consider `git init` before bulk edits.
- OAuth on Android: loopback flow works, but the token exchange initially failed because the app is backgrounded while Chrome is front — `oauth.rs post_token` now retries with backoff. Verify Google sign-in end-to-end on device after changes.

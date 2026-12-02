# PostFold

A fast, quiet, keyboard-first email client. Real IMAP/SMTP, real threading, no Electron.

<p align="center">
  <img src="docs/screenshots/inbox.png" width="49%" alt="Inbox — day-grouped threads, quiet sidebar">
  <img src="docs/screenshots/thread.png" width="49%" alt="A thread — correspondence on the ink canvas">
</p>
<p align="center">
  <img src="docs/screenshots/compose.png" width="70%" alt="Compose — no boxed form, just a hairline">
</p>

<sub>Screenshots use a seeded demo mailbox (GreenMail) — no real correspondence.</sub>

This repository contains two implementations sharing one design language:

| | **PostFold for Windows** (active flagship) | **PostFold (Tauri)** (earlier portable version) |
| --- | --- | --- |
| Stack | WinUI 3 / C# / .NET, MailKit + SQLite | Tauri 2 / Rust + React 19 / TypeScript / Tailwind 4 |
| Location | `windows/` | `src/`, `src-tauri/` |
| Platforms | Windows 10+ (MSIX) | Windows, macOS, Linux, Android, iOS |
| Status | Installed production MSIX, daily-driver candidate | Feature-complete prototype incl. mobile builds |

---

## PostFold for Windows (`windows/`)

A native Windows mail client built around one idea: **mail should feel like paper, not a web app.**
Warm ink-on-charcoal design language (Talaria-derived), Cascadia Mono metadata, hairlines instead of
boxes, one sky-blue accent used only on things you can press.

### What works today (verified live against real Gmail)

- **Google sign-in** — full OAuth2 loopback flow with PKCE, tokens in Windows PasswordVault, XOAUTH2 IMAP+SMTP. Password/app-password accounts too, with IMAP autodiscovery probe.
- **Fast batch sync** — whole folders download in single pipelined IMAP commands (300-message inbox in ~35s, most folders in 1–2s), role folders prioritized, progressive paint (mail appears folder-by-folder), 3-minute incremental re-sync while open.
- **Reading** — HTML mail rendered on padded paper-style sheets in WebView2 (scripts fully disabled, host-injected ResizeObserver for exact-fit height, no nested scrolling), plaintext fallback, clean snippet extraction (no CSS/entity junk in previews).
- **Threads** — proper References/In-Reply-To threading across folders, day-grouped list (Today / Yesterday / Previous 7 days / month), unread weight, diffed flicker-free list updates.
- **Actions** — archive/delete with correct Gmail semantics and server-first IMAP MOVE using the COPYUID uid map (no fabricated keys, no silent loss), reply compose, send verified end-to-end through Gmail SMTP.
- **Attachments** — filenames + sizes render as chips in the reading pane.
- **Links** — open in the system browser, never navigate the reading surface.
- **Ambient idle screen** — large time + weather + date after 5 minutes idle.
- **Chrome** — Edge-matched caption strip (uniform #333, seamless buttons), brand assets at every MSIX scale, Mica backdrop.
- **Packaging** — signed MSIX, proper `PostFold` identity, Start-menu presence, in-place upgrades that preserve accounts and mail.

### Architecture

```
windows/
├── PostFold.Core/         portable mail engine — no UI dependencies
│   ├── Mail/ImapSync.cs       batch sync, uid-map moves, semaphore-guarded client
│   ├── Mail/MailStore.cs      sqlite mirror: messages, threads, FTS, attachments
│   ├── Mail/MessageParser.cs  mime parsing, html-derived snippets, entity stripping
│   ├── Mail/SmtpSender.cs     XOAUTH2/password send
│   └── OAuth/GoogleAuth.cs    loopback PKCE flow, refresh math
├── PostFold.App/            WinUI 3 shell
│   ├── ViewModels/            MVVM (CommunityToolkit), diffed collections
│   ├── Models/                row models with screen-reader ToString()
│   └── MailPage.xaml          sidebar / list / reading pane / compose
└── PostFold.Core.Tests/     GreenMail integration tests (dotnet test)
```

Design tokens live in `PostFold.App/App.xaml` (`Pf*` brushes) — one file re-themes the app.
The repo-private Google OAuth client json is embedded as a resource and gitignored
(never committed — verified by history scan).

### Build & run

```powershell
cd windows/PostFold.App
dotnet build
winapp run . --detach --json     # dev launch with package identity
```

Tests need GreenMail (`~/.daddymail/greenmail/`, see below) then `dotnet test` in `PostFold.Core.Tests`.
MSIX packaging: build Release with `GenerateAppxPackageOnBuild=true`, sign with the dev cert
(`CN=AppPublisher`, trusted machine-wide), `Add-AppxPackage`. **Never enable PublishTrimmed** —
it strips CsWinRT activation code and the package crashes instantly on launch.

### Security posture

- Email HTML is hostile input: scripts, web messages, dialogs, devtools, autofill all disabled in the reading WebView; links forced external. (Height measurement is host-injected `ExecuteScriptAsync`, which works despite the script lockdown.)
- STARTTLS on standard ports; plaintext only for loopback test servers; cert validation never silently disabled for real accounts.
- OAuth scopes narrowed to mail + profile; broader scopes return only when calendar/tasks ship.
- MailKit pinned ≥ 4.16 (STARTTLS-injection + CRLF CVEs fixed).

### Roadmap

**Now — reading experience completion**
- [ ] Attachment opening (on-demand IMAP body-part fetch, save/open via launcher)
- [ ] Quoted-reply folding ("On … wrote:" collapsed behind a toggle)
- [ ] "Load images" consent for remote content (tracking protection) — Tauri version already has the model
- [ ] Trailing whitespace trim in rendered sheets

**Next — ambient & presence**
- [ ] Idle screen rework: persistent until deliberate dismissal (mouse-jiggle shouldn't kill it), "while you were away" mail digest, weather actually working (currently fails silently on geo lookup)
- [ ] New-mail notifications (Windows toast) when sync lands unseen inbox mail
- [ ] IMAP IDLE for instant inbox updates instead of the 3-minute poll

**Then — correctness hardening** (from four parallel code audits; details in git history)
- [ ] WebView-per-message virtualization (long threads currently realize one browser per message)
- [ ] Keyed list diffing (positional diff replacement-storms on new mail)
- [ ] Stable thread keys: selection survives representative-message changes
- [ ] Multi-account folder scoping (`{account, path}` everywhere — currently path-only)
- [ ] Keyboard accelerators (compose/reply/archive/delete/search), Ctrl+Enter hardened
- [ ] High-contrast theme dictionaries, 200% text-scaling pass
- [ ] Reply uses the account the thread belongs to (currently first account)
- [ ] HTML sanitization beyond script lockdown (port the Tauri app's allowlist)

**Later — surface area**
- [ ] Settings page (account management, sync intervals, image-loading default)
- [ ] Calendar / tasks / notes ports (scopes already designed for incremental grant)
- [ ] Search UI polish (FTS index already built and tested)
- [ ] Real code-signing certificate + Microsoft Store or winget distribution
- [ ] Re-enable trimming with AOT-partial properties (halves package size)

**Platform thesis**: the Tauri version already proves Android/iOS/macOS. The long-term shape is
`PostFold.Core` (portable C#) as the single engine, with native shells per platform — Windows is
the first. The alternative is consolidating on the Tauri shell everywhere; the Windows native
experiment exists to decide that with evidence, not vibes.

---

## PostFold (Tauri) — earlier portable version

One codebase, per-platform design language (`lib/platform.ts` + `themes.css`): Fluent 2 on Windows/Linux
(Mica, NavigationView), Material 3 Expressive on Android (dynamic color, spring motion), Liquid Glass
on iOS/macOS. Layouts adapt at 720px/1024px. IMAP IDLE push, unified inbox, triage screen, calendar,
tasks, notes, OAuth for Google/Microsoft, CI builds installers for all platforms
(`.github/workflows/build.yml`).

```powershell
npm install
npm run tauri dev
```

Full details in `AGENTS.md` and the git history; the Tauri tree is stable but not the active focus.

## Development notes

- Repo: **github.com/sifatbhatia/postfold** (private). Everything above is pushed.
- GreenMail for local mail tests: `~/.daddymail/greenmail/greenmail-standalone.jar` + `seed.mjs`.
- UI automation: `winapp ui inspect -a PostFold.App`, `winapp ui click <slug> -a PostFold.App`,
  `winapp ui screenshot -a PostFold.App -o out.png` — target by AutomationId.
- XAML compiler cascade rule: `WMC9999 Object reference not set` is the real error; the
  `Cannot resolve DataType` noise after it is always cascade. Look for the underlying C# error first.

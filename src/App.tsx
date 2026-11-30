import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { Effect, EffectState, getCurrentWindow } from "@tauri-apps/api/window";
import { sendNotification } from "@tauri-apps/plugin-notification";
import { errText, api } from "./lib/api";
import { useStore } from "./lib/store";
import { TopBar } from "./components/TopBar";
import { Sidebar } from "./components/Sidebar";
import { MailView } from "./components/MailView";
import { ThreadView } from "./components/ThreadView";
import { UpNext } from "./components/UpNext";
import { AccountSetup } from "./components/AccountSetup";
import { BottomNav } from "./components/BottomNav";
import { hasCustomChrome, isMac, isMaterial, isMobile, useLayout } from "./lib/platform";
import { M3_SEEDS, applyMaterialTheme } from "./lib/m3theme";
import { PenSquare } from "lucide-react";
import { CommandPalette } from "./components/CommandPalette";
import { Spinner, Toasts } from "./components/ui";
import { cx } from "./lib/util";

const Composer = lazy(() => import("./components/Composer").then((m) => ({ default: m.Composer })));
const CalendarView = lazy(() => import("./components/CalendarView").then((m) => ({ default: m.CalendarView })));
const TasksView = lazy(() => import("./components/TasksView").then((m) => ({ default: m.TasksView })));
const NotesView = lazy(() => import("./components/NotesView").then((m) => ({ default: m.NotesView })));
const SettingsView = lazy(() => import("./components/SettingsView").then((m) => ({ default: m.SettingsView })));
const Onboarding = lazy(() => import("./components/Onboarding").then((m) => ({ default: m.Onboarding })));
const Loading = <div className="grid h-full place-items-center"><Spinner size={18} /></div>;

function Home() {
  const section = useStore((s) => s.section);
  switch (section) {
    case "upnext": return <UpNext />;
    case "inbox": return <MailView mode="inbox" />;
    case "mail": return <MailView mode="mail" />;
    case "folder": return <MailView mode="folder" />;
    case "calendar": return <CalendarView />;
    case "tasks": return <TasksView />;
    case "notes": return <NotesView />;
    case "settings": return <SettingsView />;
  }
}

export default function App() {
  const { ready, init, accounts, tabs, activeTab, settings, section, handleError, navOpen, setNavOpen } = useStore();
  const layout = useLayout();
  const navVisible = layout === "phone" && activeTab === "home";

  useEffect(() => {
    document.documentElement.classList.toggle("has-nav", navVisible);
  }, [navVisible]);

  // Mobile OSes freeze IMAP IDLE sockets while the app is in the background; catch up as soon as it returns.
  useEffect(() => {
    let last = 0;
    const onVisible = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 15000) return;
      last = Date.now();
      if (useStore.getState().accounts.length) api.syncAll().catch(() => {});
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  // Android back button: drawer and open conversations push a history entry so the system back gesture pops them.
  const pushed = useRef({ nav: false, tab: false, skip: 0 });
  useEffect(() => {
    if (!isMobile) return;
    const p = pushed.current;
    if (navOpen && !p.nav) {
      history.pushState({ dm: "nav" }, "");
      p.nav = true;
    } else if (!navOpen && p.nav) {
      p.nav = false;
      p.skip++;
      history.back();
    }
  }, [navOpen]);
  useEffect(() => {
    if (!isMobile) return;
    const p = pushed.current;
    if (activeTab !== "home" && !p.tab) {
      history.pushState({ dm: "tab" }, "");
      p.tab = true;
    } else if (activeTab === "home" && p.tab) {
      p.tab = false;
      p.skip++;
      history.back();
    }
  }, [activeTab]);
  useEffect(() => {
    if (!isMobile) return;
    const onPop = () => {
      const p = pushed.current;
      if (p.skip > 0) {
        p.skip--;
        return;
      }
      const st = useStore.getState();
      if (p.nav) {
        p.nav = false;
        st.setNavOpen(false);
      } else if (p.tab) {
        p.tab = false;
        if (st.activeTab !== "home") st.closeTab(st.activeTab);
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [inOnboarding, setInOnboarding] = useState(false);
  const onboardCheck = useRef(false);

  useEffect(() => {
    if (!ready || onboardCheck.current) return;
    onboardCheck.current = true;
    if (accounts.length === 0 && useStore.getState().settings["onboarded"] !== "true") setInOnboarding(true);
  }, [ready, accounts.length]);

  useEffect(() => {
    init().catch(handleError);
    const subs = [
      listen("mail-changed", () => {
        clearTimeout(refreshTimer.current);
        refreshTimer.current = setTimeout(() => useStore.getState().refresh().catch(() => {}), 250);
      }),
      listen("calendar-changed", () => useStore.getState().refresh().catch(() => {})),
      listen("tasks-changed", () => useStore.getState().refresh().catch(() => {})),
      listen<string>("sync-error", (e) => {
        const msg = errText(e.payload.replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:\s*/i, ""));
        // transient connectivity failures are noise on mobile — mail resyncs when the network returns
        if (msg.startsWith("Couldn't reach the server")) return;
        useStore.getState().toast(msg, { kind: "error" });
      }),
    ];
    return () => {
      subs.forEach((p) => p.then((f) => f()));
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const t = settings["theme"] ?? "system";
    const mat = settings["material"] ?? "mica";
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    let cancelled = false;
    const apply = async () => {
      const dark = t === "dark" || (t === "system" && mq.matches);
      const root = document.documentElement;
      root.classList.toggle("dark", dark);
      if (isMaterial) applyMaterialTheme(settings["m3.seed"] || M3_SEEDS[0], dark);
      if (!hasCustomChrome && !isMac) {
        root.classList.remove("material");
        return;
      }
      const w = getCurrentWindow();
      try {
        await w.setTheme(t === "dark" ? "dark" : t === "light" ? "light" : null);
        await w.clearEffects();
        if (cancelled) return;
        if (isMac && (await invoke<boolean>("apply_native_glass", { enabled: mat !== "none" }).catch(() => false))) {
          root.classList.toggle("material", mat !== "none");
          return;
        }
        if (mat === "none") {
          root.classList.remove("material");
          return;
        }
        await w.setEffects({
          effects: [isMac ? Effect.Sidebar : mat === "mica" ? Effect.Mica : Effect.Acrylic],
          state: EffectState.Active,
          color: dark ? [20, 22, 27, 225] : [246, 248, 251, 225],
        });
        if (!cancelled) root.classList.add("material");
      } catch {
        root.classList.remove("material");
      }
    };
    apply();
    mq.addEventListener("change", apply);
    return () => {
      cancelled = true;
      mq.removeEventListener("change", apply);
    };
  }, [settings]);

  useEffect(() => {
    const z = Number(settings["zoom"]);
    if (z && z !== 100) getCurrentWebview().setZoom(z / 100).catch(() => {});
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!ready) return;
    const notified = new Set<string>();
    const check = async () => {
      if (useStore.getState().settings["reminders"] === "false") return;
      const now = Math.floor(Date.now() / 1000);
      try {
        const ev = await api.listEvents(now, now + 11 * 60);
        for (const e of ev) {
          if (e.allDay || e.start < now || notified.has(e.id + e.start)) continue;
          notified.add(e.id + e.start);
          const mins = Math.max(1, Math.round((e.start - now) / 60));
          sendNotification({ title: e.title, body: `Starts in ${mins} min${e.location ? ` · ${e.location}` : ""}` });
        }
      } catch {
        /* ignore */
      }
    };
    check();
    const t = setInterval(check, 60000);
    return () => clearInterval(t);
  }, [ready]);

  useEffect(() => {
    let g = 0;
    const h = (e: KeyboardEvent) => {
      const st = useStore.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        return st.setPalette(!st.paletteOpen);
      }
      if (mod && e.key.toLowerCase() === "n") {
        e.preventDefault();
        return st.openCompose();
      }
      if (mod && e.key.toLowerCase() === "w" && st.activeTab !== "home") {
        e.preventDefault();
        return st.closeTab(st.activeTab);
      }
      if (mod && e.key === "Tab") {
        e.preventDefault();
        const i = st.tabs.findIndex((t) => t.id === st.activeTab);
        const n = st.tabs[(i + (e.shiftKey ? -1 : 1) + st.tabs.length) % st.tabs.length];
        return st.setActive(n.id);
      }
      const t = e.target as HTMLElement;
      if (t?.closest?.("input,textarea,[contenteditable=true],select") || mod || e.altKey) return;
      if (g && Date.now() - g < 1200) {
        g = 0;
        const map: Record<string, () => void> = { i: () => st.go("inbox"), m: () => st.go("mail"), c: () => st.go("calendar"), t: () => st.go("tasks"), n: () => st.go("notes"), u: () => st.go("upnext") };
        if (map[e.key]) {
          e.preventDefault();
          map[e.key]();
        }
        return;
      }
      if (e.key === "g") g = Date.now();
      else if (e.key === "c") {
        e.preventDefault();
        st.openCompose();
      } else if (e.key === "/") {
        e.preventDefault();
        if (st.section !== "mail" && st.section !== "inbox" && st.section !== "folder") st.go("mail");
        st.setSearch("", true);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  if (!ready) return <div className="grid h-full place-items-center bg-app"><Spinner size={20} /></div>;

  if (inOnboarding) {
    const finish = async () => {
      await useStore.getState().setSetting("onboarded", "true");
      setInOnboarding(false);
      useStore.getState().go("mail");
    };
    return (
      <div className="flex h-full flex-col bg-app">
        <TopBar minimal />
        <main className={cx("relative min-w-0 flex-1 overflow-hidden bg-panel", layout === "desktop" && "rounded-tl-[14px] border-l border-t border-line")}>
          <Suspense fallback={Loading}><Onboarding onFinish={finish} /></Suspense>
        </main>
        <Toasts />
      </div>
    );
  }

  const needsSetup = accounts.length === 0 && section !== "settings" && ["mail", "inbox", "folder", "upnext"].includes(section);

  const compact = layout !== "desktop";
  const showBottom = navVisible;
  const showFab = isMaterial && layout === "phone" && activeTab === "home" && ["mail", "inbox", "folder"].includes(section) && accounts.length > 0;

  return (
    <div className="flex h-full flex-col bg-app rounded-[inherit]" style={isMobile ? { paddingLeft: "var(--safe-l)", paddingRight: "var(--safe-r)" } : undefined}>
      <TopBar />
      <div className="relative flex min-h-0 flex-1">
        {!compact && <Sidebar />}
        {compact && (
          <div className={cx("fixed inset-0 z-40", navOpen ? "" : "pointer-events-none")} aria-hidden={!navOpen}>
            <div className="drawer-scrim absolute inset-0 bg-black/40" style={{ opacity: navOpen ? 1 : 0 }} onClick={() => setNavOpen(false)} />
            <div className="drawer-panel absolute inset-y-0 left-0 w-[min(300px,85vw)] border-r border-line bg-panel shadow-2xl" style={{ transform: navOpen ? "translateX(0)" : "translateX(-102%)" }}>
              <Sidebar drawer />
            </div>
          </div>
        )}
        <main className={cx("relative min-w-0 flex-1 overflow-hidden bg-panel", !compact && "rounded-tl-[14px] border-l border-t border-line shadow-[-6px_0_24px_-12px_rgba(15,23,42,0.28)]")}>
          <Suspense fallback={Loading}>
          {tabs.map((t) => (
            <div key={t.id} className="absolute inset-0" style={{ display: activeTab === t.id ? "block" : "none", paddingTop: compact && isMobile ? "var(--appbar-h, 0px)" : 0 }}>
              {t.kind === "home" && (needsSetup ? <div className="h-full overflow-y-auto px-6"><AccountSetup /></div> : <Home />)}
              {t.kind === "thread" && <ThreadView tabId={t.id} accountId={t.data.accountId} threadId={t.data.threadId} rowFolder={t.data.folder} />}
              {t.kind === "compose" && <Composer tabId={t.id} init={t.data} />}
            </div>
          ))}
          </Suspense>
        </main>
      </div>
      {showBottom && <BottomNav />}
      {showFab && (
        <button className="m3-fab" onClick={() => useStore.getState().openCompose()}>
          <PenSquare size={22} className="shrink-0" />
          <span className="fab-label">Compose</span>
        </button>
      )}
      <CommandPalette />
      <Toasts />
    </div>
  );
}



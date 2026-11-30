import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ArrowLeft, ArrowRight, CalendarDays, Clock, Copy, FileText, Mail, Menu, Minus, Pencil, PenSquare, Plus, Search, Square, X } from "lucide-react";
import { hasCustomChrome, isMac, isMaterial, isMobile, useLayout } from "../lib/platform";
import { useStore, type Tab } from "../lib/store";
import { cx } from "../lib/util";
import { Avatar, Spinner } from "./ui";
import logoMark from "../assets/logo-mark.png";

const win = getCurrentWindow();
const drag = isMobile ? {} : { "data-tauri-drag-region": true };

function tabIcon(t: Tab, section: string) {
  if (t.kind === "home") return section === "calendar" ? <CalendarDays size={14} /> : <Mail size={14} />;
  if (t.kind === "thread") return <Mail size={14} />;
  if (t.kind === "compose") return t.saving ? <Spinner size={13} /> : <Pencil size={13} />;
  if (t.kind === "event") return <CalendarDays size={14} />;
  return <FileText size={14} />;
}

const SECTION_TITLES: Record<string, string> = { upnext: "Up next", inbox: "Inbox", mail: "Mail", calendar: "Calendar", tasks: "Tasks", notes: "Notes", settings: "Settings" };

export function TopBar({ minimal }: { minimal?: boolean }) {
  const { tabs, activeTab, setActive, closeTab, openCompose, go, section, folderSel, setSearch, search, searchOpen, accounts, scopeAccount } = useStore();
  const [maxed, setMaxed] = useState(false);
  const hist = useRef<string[]>(["home"]);
  const hi = useRef(0);
  const nav = useRef(false);
  const [, force] = useState(0);

  useEffect(() => {
    win.isMaximized().then(setMaxed);
    const un = win.onResized(() => win.isMaximized().then(setMaxed));
    return () => {
      un.then((f) => f());
    };
  }, []);

  useEffect(() => {
    if (nav.current) {
      nav.current = false;
      return;
    }
    if (hist.current[hi.current] === activeTab) return;
    hist.current = [...hist.current.slice(0, hi.current + 1), activeTab].slice(-50);
    hi.current = hist.current.length - 1;
    force((x) => x + 1);
  }, [activeTab]);

  const step = (d: number) => {
    let i = hi.current + d;
    while (i >= 0 && i < hist.current.length && !tabs.find((t) => t.id === hist.current[i])) i += d;
    if (i < 0 || i >= hist.current.length) return;
    hi.current = i;
    nav.current = true;
    setActive(hist.current[i]);
    force((x) => x + 1);
  };

  const homeTitle = section === "folder" ? folderSel?.name ?? "Folder" : SECTION_TITLES[section];

  const controls = hasCustomChrome ? (
    <div className="flex h-full items-center">
      <button className="grid h-full w-11 place-items-center text-muted hover:bg-[var(--side-hover)]" onClick={() => win.minimize()}><Minus size={14} /></button>
      <button className="grid h-full w-11 place-items-center text-muted hover:bg-[var(--side-hover)]" onClick={() => win.toggleMaximize()}>{maxed ? <Copy size={12} /> : <Square size={11} />}</button>
      <button className="grid h-full w-11 place-items-center text-muted hover:bg-danger hover:text-white" onClick={() => win.close()}><X size={15} /></button>
    </div>
  ) : null;
  const activeInfo = tabs.find((t) => t.id === activeTab);
  const layout = useLayout();
  const compact = layout !== "desktop";
  const lead = isMac ? "pl-[78px]" : "pl-3";
  const barPad = isMobile ? { paddingTop: "var(--safe-t)", paddingLeft: "var(--safe-l)", paddingRight: "var(--safe-r)" } : undefined;

  const mailHome = activeTab === "home" && (section === "mail" || section === "inbox" || section === "folder");
  if (compact && !minimal && isMobile && layout === "phone" && mailHome) {
    // Phone mail screens: menu and account sit outside a clean search pill, Gmail-style.
    const acct = accounts.find((a) => a.id === scopeAccount) ?? accounts[0];
    const where = section === "folder" ? folderSel?.name ?? "folder" : section === "inbox" ? "inbox" : "mail";
    return (
      <div className="appbar flex shrink-0 select-none flex-col bg-app" style={barPad}>
        <div className="appbar-row flex h-12 items-center gap-1.5 px-2">
          <button className="icon-btn shrink-0" title="Menu" onClick={() => useStore.getState().setNavOpen(true)}><Menu size={20} /></button>
          <div className="search-pill flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-full bg-sunken pl-4 pr-1.5">
            <Search size={18} className="shrink-0 text-muted" />
            <input
              className="h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted"
              placeholder={`Search ${where}`}
              aria-label={`Search ${where}`}
              value={searchOpen ? search : ""}
              enterKeyHint="search"
              onFocus={() => !searchOpen && setSearch("", true)}
              onChange={(e) => setSearch(e.target.value, true)}
            />
            {searchOpen && (
              <button className="grid size-8 shrink-0 place-items-center rounded-full text-muted" title="Clear search" aria-label="Clear search" onClick={() => setSearch("", false)}><X size={16} /></button>
            )}
          </div>
          <button className="grid size-10 shrink-0 place-items-center rounded-full" title={acct ? acct.email : "Accounts"} onClick={() => go("settings", { settingsPage: "accounts" })}>
            <Avatar name={acct?.name || acct?.email} email={acct?.email} size={32} color={acct?.color} />
          </button>
        </div>
      </div>
    );
  }

  if (compact && !minimal) {
    const inThread = activeTab !== "home";
    return (
      <div {...drag} className="appbar flex shrink-0 select-none flex-col bg-app" style={barPad}>
        <div {...drag} className={cx("appbar-row flex h-12 items-center gap-1 pr-1 [@media(pointer:fine)]:h-10", lead)}>
          {inThread ? (
            <button className="icon-btn" title="Back" onClick={() => closeTab(activeTab)}><ArrowLeft size={18} /></button>
          ) : (
            <button className="icon-btn" title="Menu" onClick={() => useStore.getState().setNavOpen(true)}><Menu size={18} /></button>
          )}
          {activeInfo?.kind === "thread" && isMobile ? (
            <div className="flex-1" />
          ) : (
            <div {...drag} className={cx("appbar-title min-w-0 flex-1 truncate px-1 text-[15px] font-semibold tracking-tight", isMobile && activeInfo?.kind === "compose" && "pr-44")}>{inThread ? activeInfo?.title ?? "" : homeTitle}</div>
          )}
          {!inThread && (
            <div className="ml-auto flex items-center gap-1">
              <button className="icon-btn" title="Search" onClick={() => { go("mail"); setSearch("", true); }}><Search size={17} /></button>
              {!isMaterial && <button className="icon-btn" title="Compose" onClick={() => openCompose()}><PenSquare size={17} /></button>}
            </div>
          )}
          {controls}
        </div>
      </div>
    );
  }

  if (minimal) {
    return (
      <div {...drag} className={cx("flex h-10 shrink-0 items-center select-none", hasCustomChrome ? "justify-between" : "justify-center")} style={barPad}>
        <div {...drag} className={cx("flex items-center", hasCustomChrome ? lead : "")}>
          <img src={logoMark} alt="PostFold" className="size-[22px] select-none" draggable={false} />
        </div>
        {controls}
      </div>
    );
  }

  return (
    <div {...drag} className="flex h-10 shrink-0 items-center select-none">
      <div {...drag} className={cx("flex w-[216px] shrink-0 items-center justify-between pr-2", isMac ? "pl-[78px]" : "pl-3")}>
        <div {...drag} className="flex items-center gap-2 font-semibold tracking-tight">
          <img src={logoMark} alt="PostFold" className="size-[22px] select-none" draggable={false} />
        </div>
        <div className="flex items-center">
          <button className="icon-btn" title="Search (/)" onClick={() => { go("mail"); setSearch("", true); }}>
            <Search size={15} />
          </button>
          <button className="icon-btn" title="Compose (C)" onClick={() => openCompose()}>
            <PenSquare size={15} />
          </button>
        </div>
      </div>
      <div className="flex items-center gap-0.5 pr-1">
        <button className="icon-btn" title="Back" disabled={hi.current <= 0} onClick={() => step(-1)}>
          <ArrowLeft size={15} className={hi.current <= 0 ? "opacity-40" : ""} />
        </button>
        <button className="icon-btn" title="Forward" onClick={() => step(1)}>
          <ArrowRight size={15} className={hi.current >= hist.current.length - 1 ? "opacity-40" : ""} />
        </button>
        <button className="icon-btn" title="Up next" onClick={() => go("upnext")}>
          <Clock size={15} />
        </button>
        <button className={cx("icon-btn", activeTab === "home" && "active")} title="Mail home" onClick={() => setActive("home")}>
          <Mail size={15} />
        </button>
      </div>
      <div {...drag} className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
        {tabs.map((t) => (
          <div
            key={t.id}
            onClick={() => setActive(t.id)}
            onAuxClick={(e) => e.button === 1 && closeTab(t.id)}
            className={cx(
              "group flex h-7 min-w-0 max-w-[190px] items-center gap-1.5 rounded-lg px-2.5",
              activeTab === t.id ? "bg-panel shadow-[0_0_0_1px_var(--line)]" : "text-muted hover:bg-[var(--side-hover)]",
            )}
          >
            <span className="shrink-0 text-muted">{tabIcon(t, section)}</span>
            <span className="truncate">{t.kind === "home" ? homeTitle : t.title}</span>
            {t.kind !== "home" && (
              <button
                className="ml-0.5 hidden size-4 shrink-0 place-items-center rounded text-subtle hover:bg-selected hover:text-fg group-hover:grid"
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(t.id);
                }}
              >
                <X size={11} />
              </button>
            )}
          </div>
        ))}
        <button className="icon-btn shrink-0" title="New message" onClick={() => openCompose()}>
          <Plus size={15} />
        </button>
        <div {...drag} className="h-full flex-1" />
      </div>
      {controls}
    </div>
  );
}


import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarDays, CheckCircle2, Clock, Inbox, Mail, Moon, NotebookText, PenSquare, RefreshCw, Search, Settings } from "lucide-react";
import { api, type ThreadRow } from "../lib/api";
import { useStore } from "../lib/store";
import { cx, listTime } from "../lib/util";

interface Item {
  id: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

export function CommandPalette() {
  const { paletteOpen, setPalette, go, openCompose, openThread, setSearch, settings, setSetting, folders, accounts } = useStore();
  const [q, setQ] = useState("");
  const [hl, setHl] = useState(0);
  const [threads, setThreads] = useState<ThreadRow[]>([]);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (paletteOpen) {
      setQ("");
      setHl(0);
      setTimeout(() => input.current?.focus(), 0);
    }
  }, [paletteOpen]);

  useEffect(() => {
    if (!paletteOpen || q.trim().length < 2) return setThreads([]);
    const t = setTimeout(() => api.listThreads({ search: q, limit: 6 }).then(setThreads).catch(() => {}), 120);
    return () => clearTimeout(t);
  }, [q, paletteOpen]);

  const close = () => setPalette(false);
  const commands: Item[] = useMemo(() => {
    const c: Item[] = [
      { id: "compose", label: "Compose new message", hint: "C", icon: <PenSquare size={15} />, run: () => openCompose() },
      { id: "upnext", label: "Go to Up next", icon: <Clock size={15} />, run: () => go("upnext") },
      { id: "inbox", label: "Go to Inbox", hint: "G I", icon: <Inbox size={15} />, run: () => go("inbox") },
      { id: "mail", label: "Go to Mail", hint: "G M", icon: <Mail size={15} />, run: () => go("mail") },
      { id: "calendar", label: "Go to Calendar", hint: "G C", icon: <CalendarDays size={15} />, run: () => go("calendar") },
      { id: "tasks", label: "Go to Tasks", hint: "G T", icon: <CheckCircle2 size={15} />, run: () => go("tasks") },
      { id: "notes", label: "Go to Notes", hint: "G N", icon: <NotebookText size={15} />, run: () => go("notes") },
      { id: "settings", label: "Open Settings", icon: <Settings size={15} />, run: () => go("settings") },
      { id: "search", label: "Search mail", hint: "/", icon: <Search size={15} />, run: () => { go("mail"); setSearch("", true); } },
      { id: "sync", label: "Sync everything now", icon: <RefreshCw size={15} />, run: () => api.syncAll().catch(useStore.getState().handleError) },
      { id: "theme", label: "Toggle dark mode", icon: <Moon size={15} />, run: () => setSetting("theme", document.documentElement.classList.contains("dark") ? "light" : "dark") },
    ];
    for (const f of folders.filter((f) => f.role !== "inbox")) {
      const a = accounts.find((x) => x.id === f.accountId);
      c.push({ id: `f:${f.accountId}:${f.path}`, label: `Go to ${f.name}`, hint: a?.email, icon: <Mail size={15} />, run: () => go("folder", { folder: { accountId: f.accountId, path: f.path, name: f.name } }) });
    }
    return c;
  }, [go, openCompose, setSearch, setSetting, folders, accounts, settings]);

  const filtered = commands.filter((c) => c.label.toLowerCase().includes(q.toLowerCase())).slice(0, 8);
  const items: Item[] = [
    ...filtered,
    ...threads.map((t) => ({ id: t.id, label: t.subject || "(no subject)", hint: `${t.fromName || t.fromAddr} · ${listTime(t.date)}`, icon: <Mail size={15} />, run: () => openThread(t) })),
  ];

  if (!paletteOpen) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-start justify-center bg-black/25 pt-[14vh]" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="pop w-[560px] overflow-hidden rounded-xl border border-line bg-panel shadow-pop">
        <div className="flex items-center gap-2 border-b border-line px-3">
          <Search size={15} className="text-muted" />
          <input
            ref={input}
            className="h-11 flex-1 bg-transparent outline-none"
            placeholder="Type a command or search mail…"
            value={q}
            onChange={(e) => { setQ(e.target.value); setHl(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setHl((h) => Math.min(items.length - 1, h + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setHl((h) => Math.max(0, h - 1)); }
              else if (e.key === "Enter") { items[hl]?.run(); close(); }
              else if (e.key === "Escape") close();
            }}
          />
        </div>
        <div className="max-h-[360px] overflow-y-auto p-1.5">
          {items.length === 0 && <div className="p-4 text-center text-muted">No results</div>}
          {items.map((it, i) => (
            <button key={it.id} className={cx("menu-item h-9", i === hl && "hl")} onMouseMove={() => setHl(i)} onClick={() => { it.run(); close(); }}>
              <span className="text-muted">{it.icon}</span>
              <span className="flex-1 truncate">{it.label}</span>
              {it.hint && <span className="shrink-0 text-[12px] text-subtle">{it.hint}</span>}
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

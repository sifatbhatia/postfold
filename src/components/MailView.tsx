import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Archive, Check, ChevronDown, Clock, Inbox as InboxIcon, MailOpen, Mail as MailIcon, Paperclip, PenSquare, RefreshCw, Search, Star, Trash2, X, ShieldAlert, Sparkles, Loader2 } from "lucide-react";
import { api, type ListQuery, type ThreadRow } from "../lib/api";
import { useStore, tagColor } from "../lib/store";
import { archive, isHidden, markRead, notSpam, onHiddenChange, openDraft, snooze, spam, star, trash } from "../lib/actions";
import { cx, dedupeSnippet, displayName, groupLabel, listTime } from "../lib/util";
import { Avatar, Dot, Empty, MenuItem, Popover, Spinner } from "./ui";
import { SnoozeMenu } from "./SnoozeMenu";
import { isMobile, useIsPhone } from "../lib/platform";

function useRows(q: ListQuery, enabled = true) {
  const version = useStore((s) => s.version);
  const [rows, setRows] = useState<ThreadRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [hv, setHv] = useState(0);
  const key = JSON.stringify(q);
  useEffect(() => onHiddenChange(() => setHv((x) => x + 1)), []);
  useEffect(() => {
    if (!enabled) return;
    let dead = false;
    const t = setTimeout(
      () => {
        api
          .listThreads(JSON.parse(key))
          .then((r) => !dead && (setRows(r), setLoading(false)))
          .catch((e) => {
            useStore.getState().handleError(e);
            setLoading(false);
          });
      },
      q.search ? 150 : 0,
    );
    return () => {
      dead = true;
      clearTimeout(t);
    };
  }, [key, version, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = useMemo(() => rows.filter((r) => !isHidden(r.ids)), [rows, hv]); // eslint-disable-line react-hooks/exhaustive-deps
  return { rows: visible, loading };
}

const SWIPE_COMMIT = 96;

function PhoneRow({ r, who, unread, checked, anySelected, isSent, role, onOpen, onToggle }: {
  r: ThreadRow;
  who: string;
  unread: boolean;
  checked: boolean;
  anySelected: boolean;
  isSent: boolean;
  role: string;
  onOpen: () => void;
  onToggle: () => void;
}) {
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const t0 = useRef<{ x: number; y: number; mode: "" | "h" | "v" } | null>(null);
  const swiped = useRef(false);
  const ids = r.ids;
  const archiveAction = role !== "archive";

  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) {
      t0.current = null;
      swiped.current = true;
      setDragging(false);
      setDx(0);
      return;
    }
    const p = e.touches[0];
    t0.current = { x: p.clientX, y: p.clientY, mode: "" };
    swiped.current = false;
  };
  const onTouchMove = (e: React.TouchEvent) => {
    const s = t0.current;
    if (!s) return;
    if (e.touches.length !== 1) {
      t0.current = null;
      swiped.current = true;
      setDragging(false);
      setDx(0);
      return;
    }
    const p = e.touches[0];
    const ddx = p.clientX - s.x;
    const ddy = p.clientY - s.y;
    if (!s.mode) {
      if (Math.abs(ddx) > 10 && Math.abs(ddx) > Math.abs(ddy) * 1.4) s.mode = "h";
      else if (Math.abs(ddy) > 10) s.mode = "v";
    }
    if (s.mode === "h") {
      setDragging(true);
      setDx(Math.max(-160, Math.min(160, ddx)));
    }
  };
  const onTouchEnd = () => {
    const s = t0.current;
    t0.current = null;
    setDragging(false);
    if (s?.mode === "h") {
      swiped.current = true;
      if (dx <= -SWIPE_COMMIT) archiveAction ? archive(ids) : trash(ids);
      else if (dx >= SWIPE_COMMIT) markRead(unread ? ids : [r.id], unread);
    }
    setDx(0);
  };
  const onTouchCancel = () => {
    t0.current = null;
    swiped.current = true;
    setDragging(false);
    setDx(0);
  };

  const label = dx < 0 ? (archiveAction ? "Archive" : "Trash") : unread ? "Read" : "Unread";
  const armed = Math.abs(dx) >= SWIPE_COMMIT;

  return (
    <div data-row={r.id} className="mail-row relative overflow-hidden border-b border-line/70">
      <div className={cx("absolute inset-0 flex items-center px-5 text-[13px] font-semibold text-white", dx < 0 ? "justify-end" : "justify-start", dx < 0 ? (archiveAction ? "bg-accent" : "bg-danger") : "bg-ok")} style={{ opacity: dx === 0 ? 0 : armed ? 1 : 0.75 }}>
        {dx < 0 ? archiveAction ? <Archive size={18} /> : <Trash2 size={18} /> : unread ? <MailOpen size={18} /> : <MailIcon size={18} />}
        <span className="mx-2">{label}</span>
      </div>
      <div
        onClick={() => !swiped.current && onOpen()}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchCancel}
        className={cx("relative flex items-start gap-3 bg-panel px-3 py-2.5 active:bg-hover", checked && "bg-accent/10")}
        style={{ transform: `translateX(${dx}px)`, transition: dragging ? "none" : "transform 220ms cubic-bezier(0.32,0.72,0,1)", touchAction: "pan-y" }}
      >
        <div className="relative mt-0.5 grid size-9 shrink-0 place-items-center" onClick={(e) => { e.stopPropagation(); onToggle(); }}>
          {anySelected || checked ? (
            <span className={cx("grid size-6 place-items-center rounded-full border", checked ? "border-accent bg-accent text-accent-fg" : "border-strong bg-panel")}>{checked && <Check size={14} strokeWidth={3} />}</span>
          ) : (
            <Avatar name={isSent ? displayName(r.to[0] ?? { name: "", address: "?" }) : r.fromName} email={isSent ? r.to[0]?.address : r.fromAddr} size={36} />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {unread && <span className="size-2 shrink-0 rounded-full bg-accent" />}
            <span className={cx("min-w-0 flex-1 truncate text-[14.5px]", unread ? "font-semibold" : "text-fg/90")}>
              {who}
              {r.count > 1 && <span className="ml-1 font-normal text-muted">({r.count})</span>}
            </span>
            {r.hasAttach && <Paperclip size={12} className="shrink-0 text-subtle" />}
            {r.flagged && <Star size={12} className="shrink-0 fill-warn text-warn" />}
            <span className="shrink-0 text-[12px] tabular-nums text-muted">{r.snoozedUntil ? listTime(r.snoozedUntil) : listTime(r.date)}</span>
          </div>
          <div className={cx("truncate text-[13.5px]", unread ? "font-medium" : "text-fg/80")}>{r.subject || "(no subject)"}</div>
          <div className="truncate text-[13px] text-muted">{dedupeSnippet(r.subject, r.snippet)}</div>
        </div>
      </div>
    </div>
  );
}

function Row({
  r,
  focused,
  checked,
  anySelected,
  tags,
  isSent,
  onOpen,
  onToggle,
  onFocus,
  role,
}: {
  r: ThreadRow;
  focused: boolean;
  checked: boolean;
  anySelected: boolean;
  tags: ReturnType<typeof useStore.getState>["tags"];
  isSent: boolean;
  onOpen: () => void;
  onToggle: () => void;
  onFocus: () => void;
  role: string;
}) {
  const phone = useIsPhone();
  const unread = r.unreadCount > 0;
  const snoozeRef = useRef<HTMLButtonElement>(null);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const who = isSent && r.to.length ? `To: ${r.to.map(displayName).join(", ")}` : r.draft ? "Draft" : r.fromName || r.fromAddr.split("@")[0] || "(unknown)";
  const stop = (f: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    f();
  };
  const ids = r.ids;
  if (phone) return <PhoneRow r={r} who={who} unread={unread} checked={checked} anySelected={anySelected} isSent={isSent} role={role} onOpen={onOpen} onToggle={onToggle} />;
  return (
    <div
      data-row={r.id}
      onClick={onOpen}
      onMouseMove={onFocus}
      className={cx("group relative mx-2 flex h-[38px] items-center gap-2.5 rounded-lg px-2", focused ? "bg-selected" : "hover:bg-hover", checked && "bg-accent/10")}
    >
      <div className="relative grid size-[22px] shrink-0 place-items-center" onClick={stop(onToggle)}>
        <span className={cx(anySelected || checked ? "hidden" : "group-hover:hidden")}>
          <Avatar name={isSent ? displayName(r.to[0] ?? { name: "", address: "?" }) : r.fromName} email={isSent ? r.to[0]?.address : r.fromAddr} size={22} />
        </span>
        <span
          className={cx(
            "size-[16px] place-items-center rounded-[5px] border",
            anySelected || checked ? "grid" : "hidden group-hover:grid",
            checked ? "border-accent bg-accent text-accent-fg" : "border-strong bg-panel",
          )}
        >
          {checked && <Check size={11} strokeWidth={3} />}
        </span>
      </div>
      <div className={cx("w-[140px] shrink-0 truncate", unread ? "font-semibold" : "text-muted")}>
        {who}
        {r.count > 1 && <span className="ml-1 font-normal text-muted">({r.count})</span>}
      </div>
      <div className="w-[92px] shrink-0">
        {r.tag && (
          <span className="inline-flex max-w-full items-center gap-1.5 text-[12px] text-muted">
            <Dot color={tagColor(tags, r.tag)} />
            <span className="truncate">{r.tag}</span>
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {r.flagged && <Star size={12} className="shrink-0 fill-warn text-warn" />}
        <span className={cx("shrink-0 max-w-[55%] truncate", unread ? "font-semibold" : "text-fg/80")}>{r.subject || "(no subject)"}</span>
        <span className="truncate text-muted">{dedupeSnippet(r.subject, r.snippet)}</span>
      </div>
      {r.hasAttach && <Paperclip size={12} className="shrink-0 text-subtle" />}
      {r.action && (
        <span className="hidden max-w-[210px] shrink-0 items-center gap-1.5 truncate rounded-full border border-line px-2 py-[1px] text-[12px] text-muted xl:inline-flex">
          <Dot color="var(--warn)" size={6} />
          <span className="truncate">{r.action}</span>
        </span>
      )}
      <div className="w-[48px] shrink-0 text-right text-[12px] tabular-nums text-muted group-hover:invisible">{r.snoozedUntil ? listTime(r.snoozedUntil) : listTime(r.date)}</div>
      <div className="absolute right-2 hidden items-center gap-0.5 rounded-lg bg-selected px-1 group-hover:flex" onClick={(e) => e.stopPropagation()}>
        {role === "junk" ? (
          <button className="icon-btn" title="Not spam" onClick={stop(() => notSpam(ids))}>
            <InboxIcon size={14} />
          </button>
        ) : (
          role !== "archive" && (
            <button className="icon-btn" title="Archive (E)" onClick={stop(() => archive(ids))}>
              <Archive size={14} />
            </button>
          )
        )}
        <button className="icon-btn" title="Trash (#)" onClick={stop(() => trash(ids))}>
          <Trash2 size={14} />
        </button>
        <button className="icon-btn" title={unread ? "Mark read" : "Mark unread"} onClick={stop(() => markRead(unread ? ids : [r.id], unread))}>
          {unread ? <MailOpen size={14} /> : <MailIcon size={14} />}
        </button>
        <button className="icon-btn" title="Snooze (Z)" ref={snoozeRef} onClick={stop(() => setSnoozeOpen(true))}>
          <Clock size={14} />
        </button>
        <button className="icon-btn" title="Star (S)" onClick={stop(() => star(ids, !r.flagged))}>
          <Star size={14} className={r.flagged ? "fill-warn text-warn" : ""} />
        </button>
      </div>
      {snoozeOpen && (
        <Popover anchor={snoozeRef} onClose={() => setSnoozeOpen(false)} align="right">
          <SnoozeMenu onPick={(u) => snooze(ids, u)} onClose={() => setSnoozeOpen(false)} />
        </Popover>
      )}
    </div>
  );
}

export function MailView({ mode }: { mode: "mail" | "inbox" | "folder" }) {
  const { accounts, folders, tags, counts, scopeAccount, setScope, mailView, setMailView, folderSel, search, setSearch, searchOpen, settings, openThread, openCompose, setSelected, selected, activeTab, handleError, toast, syncing } = useStore();
  const phoneUi = useIsPhone();
  const [limit, setLimit] = useState(80);
  const [cursor, setCursor] = useState(0);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [more, setMore] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const hdrRef = useRef<HTMLButtonElement>(null);
  const [hdrOpen, setHdrOpen] = useState(false);
  const [snoozeBulk, setSnoozeBulk] = useState(false);
  const bulkSnoozeRef = useRef<HTMLButtonElement>(null);

  const searching = searchOpen && search.trim().length > 0;
  // Pull-to-refresh: the indicator is moved directly so a drag never re-renders the list.
  const [pulling, setPulling] = useState(false);
  const pullFrom = useRef<number | null>(null);
  const pullBy = useRef(0);
  const pullEl = useRef<HTMLDivElement>(null);
  const paintPull = (p: number) => {
    const el = pullEl.current;
    if (!el) return;
    el.style.transform = `translateY(${p - 40}px)`;
    el.style.opacity = String(Math.min(1, p / 64));
    (el.firstElementChild as HTMLElement | null)?.style.setProperty("transform", `rotate(${p * 4}deg)`);
  };
  const refreshNow = () => {
    if (useStore.getState().syncing) return;
    useStore.getState().setSyncing(true);
    api.syncAll().catch(handleError).finally(() => useStore.getState().setSyncing(false));
  };
  const onPullStart = (e: React.TouchEvent) => {
    pullBy.current = 0;
    pullFrom.current = e.touches.length === 1 && (scrollRef.current?.scrollTop ?? 1) <= 0 ? e.touches[0].clientY : null;
  };
  const onPullMove = (e: React.TouchEvent) => {
    if (pullFrom.current === null) return;
    if (e.touches.length !== 1) {
      pullFrom.current = null;
      pullBy.current = 0;
      setPulling(false);
      return;
    }
    const d = e.touches[0].clientY - pullFrom.current;
    if (d <= 0) {
      pullFrom.current = null;
      pullBy.current = 0;
      setPulling(false);
      return;
    }
    pullBy.current = Math.min(110, d * 0.5);
    if (!pulling) setPulling(true);
    paintPull(pullBy.current);
  };
  const onPullEnd = () => {
    if (pullBy.current >= 64) refreshNow();
    pullFrom.current = null;
    pullBy.current = 0;
    setPulling(false);
  };
  const onPullCancel = () => {
    pullFrom.current = null;
    pullBy.current = 0;
    setPulling(false);
  };
  useEffect(() => {
    if (pulling) paintPull(pullBy.current);
  }, [pulling]);
  useEffect(() => () => document.documentElement.classList.remove("fab-mini"), []);
  const folderRole = mode === "folder" ? folderSel?.role ?? "" : "inbox";

  const q: ListQuery = useMemo(() => {
    const base: ListQuery = { accountId: mode === "folder" ? folderSel?.accountId ?? null : scopeAccount, limit };
    if (searching) return { ...base, accountId: scopeAccount, search };
    if (mode === "mail") {
      if (mailView === "needs") return { ...base, role: "inbox", view: "needs" };
      if (mailView === "vip") return { ...base, role: "inbox", view: "vip" };
      if (mailView.startsWith("tag:")) return { ...base, role: "inbox", view: "tag", tag: mailView.slice(4) };
      return { ...base, role: "inbox" };
    }
    if (mode === "inbox") return { ...base, role: "inbox", view: unreadOnly ? "unread" : "" };
    if (folderSel?.path) return { ...base, folder: folderSel.path };
    return { ...base, role: folderSel?.role };
  }, [mode, mailView, scopeAccount, folderSel, limit, searching, search, unreadOnly]);

  const { rows, loading } = useRows(q);
  useEffect(() => {
    setLimit(80);
    setCursor(0);
    setSelected(new Set());
  }, [mode, mailView, scopeAccount, folderSel, searching]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

  const pinnedTabs = useMemo(() => {
    const t = settings["mail.tabs"] ? (JSON.parse(settings["mail.tabs"]) as string[]) : ["Sales", "Investors", "FYI"];
    return t.filter((n) => tags.some((x) => x.name === n));
  }, [settings, tags]);

  const groups = useMemo(() => {
    const out: { label: string; rows: ThreadRow[] }[] = [];
    for (const r of rows) {
      const label = folderRole === "snoozed" ? "Snoozed" : groupLabel(r.date);
      const last = out[out.length - 1];
      if (last && last.label === label) last.rows.push(r);
      else out.push({ label, rows: [r] });
    }
    return out;
  }, [rows, folderRole]);

  const open = useCallback(
    (r: ThreadRow) => {
      if (r.draft) {
        openDraft(r);
        return;
      }
      openThread(r);
      if (r.unreadCount > 0) markRead(r.ids, true);
    },
    [openThread],
  );

  const selRows = rows.filter((r) => selected.has(r.id));
  const toggle = (id: string) => {
    const n = new Set(selected);
    n.has(id) ? n.delete(id) : n.add(id);
    setSelected(n);
  };
  const act = (kind: "archive" | "trash" | "spam" | "read" | "unread" | "star", rs: ThreadRow[]) => {
    if (!rs.length) return;
    const ids = rs.flatMap((r) => r.ids);
    if (kind === "archive") archive(ids, rs.length);
    else if (kind === "trash") trash(ids, rs.length);
    else if (kind === "spam") spam(ids);
    else if (kind === "read") markRead(ids, true);
    else if (kind === "unread") markRead(rs.map((r) => r.id), false);
    else star(ids, !rs.every((r) => r.flagged));
    setSelected(new Set());
  };

  useEffect(() => {
    if (activeTab !== "home") return;
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t?.closest?.("input,textarea,[contenteditable=true],select") || e.ctrlKey || e.metaKey || e.altKey) return;
      const cur = rows[cursor];
      const targets = selRows.length ? selRows : cur ? [cur] : [];
      switch (e.key) {
        case "j":
        case "ArrowDown":
          e.preventDefault();
          keyNav.current = true;
          setCursor((c) => Math.min(rows.length - 1, c + 1));
          break;
        case "k":
        case "ArrowUp":
          e.preventDefault();
          keyNav.current = true;
          setCursor((c) => Math.max(0, c - 1));
          break;
        case "Enter":
        case "o":
          cur && open(cur);
          break;
        case "x":
          cur && toggle(cur.id);
          break;
        case "e":
          act("archive", targets);
          break;
        case "#":
        case "Delete":
          act("trash", targets);
          break;
        case "!":
          act("spam", targets);
          break;
        case "s":
          act("star", targets);
          break;
        case "u":
          act(targets.every((r) => r.unreadCount === 0) ? "unread" : "read", targets);
          break;
        case "Escape":
          if (selected.size) setSelected(new Set());
          break;
        default:
          return;
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  const keyNav = useRef(false);
  useEffect(() => {
    // Only follow the cursor when it moved via the keyboard. Sync refreshes replace `rows`
    // constantly; scrolling then yanks the list back to the cursor while the user is reading.
    if (!keyNav.current) return;
    keyNav.current = false;
    const r = rows[cursor];
    if (!r) return;
    scrollRef.current?.querySelector(`[data-row="${CSS.escape(r.id)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cursor, rows]);

  const scopedAcct = accounts.find((a) => a.id === scopeAccount);
  const title = mode === "mail" ? "Mail" : mode === "inbox" ? "Inbox" : folderSel?.name ?? "Folder";
  const isSent = folderRole === "sent" || folderRole === "drafts";
  const canLoadMore = rows.length >= limit;
  const aiOn = !!settings["ai.api_key"] || !!settings["ai.base_url"];

  const loadOlder = async () => {
    setMore(true);
    try {
      if (rows.length >= limit) setLimit((l) => l + 80);
      else {
        const targets = mode === "folder" && folderSel?.path ? [{ a: folderSel.accountId!, f: folderSel.path }] : folders.filter((f) => f.role === (folderRole || "inbox") && (!scopeAccount || f.accountId === scopeAccount)).map((f) => ({ a: f.accountId, f: f.path }));
        let n = 0;
        for (const t of targets) n += await api.loadOlder(t.a, t.f, 100);
        if (!n) toast("No older messages on the server");
        else setLimit((l) => l + n);
      }
    } catch (e) {
      handleError(e);
    } finally {
      setMore(false);
    }
  };

  const enrich = async () => {
    setEnriching(true);
    try {
      const n = await api.aiEnrich(25);
      toast(`AI triaged ${n} message${n === 1 ? "" : "s"}`, { kind: "ok" });
    } catch (e) {
      handleError(e);
    } finally {
      setEnriching(false);
    }
  };

  const pill = (id: string, label: string, count?: number) => (
    <button
      key={id}
      onClick={() => setMailView(id)}
      className={cx("flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[12.5px]", mailView === id ? "bg-selected font-medium" : "text-muted hover:bg-hover")}
    >
      {label}
      {!!count && (!phoneUi || id === "needs") && <span className="text-[11px] tabular-nums text-muted">{count}</span>}
    </button>
  );

  return (
    <div className="flex h-full min-w-0 flex-col">
      <div className={cx("flex h-12 shrink-0 items-center justify-between px-5 max-md:h-11 max-md:justify-end max-md:px-3", selected.size === 0 && "max-md:hidden")}>
        <div className="flex items-center gap-1 max-md:hidden">
          <button ref={hdrRef} className="flex items-center gap-1 rounded-md px-1 text-[15px] font-semibold hover:bg-hover" onClick={() => setHdrOpen((o) => !o)}>
            {title}
            <ChevronDown size={14} className="text-muted" />
          </button>
          {scopedAcct && <span className="ml-1 truncate text-muted">{scopedAcct.email}</span>}
          {hdrOpen && (
            <Popover anchor={hdrRef} onClose={() => setHdrOpen(false)} width={230}>
              <MenuItem checked={!scopeAccount} onClick={() => { setScope(null); setHdrOpen(false); }}>All accounts</MenuItem>
              {accounts.map((a) => (
                <MenuItem key={a.id} checked={scopeAccount === a.id} onClick={() => { setScope(a.id); setHdrOpen(false); }}>
                  {a.email}
                </MenuItem>
              ))}
            </Popover>
          )}
        </div>
        <div className="flex items-center gap-0.5">
          {selected.size > 0 ? (
            <>
              <span className="mr-2 text-muted">{selected.size} selected</span>
              <button className="icon-btn" title="Archive" onClick={() => act("archive", selRows)}><Archive size={15} /></button>
              <button className="icon-btn" title="Trash" onClick={() => act("trash", selRows)}><Trash2 size={15} /></button>
              <button className="icon-btn" title="Spam" onClick={() => act("spam", selRows)}><ShieldAlert size={15} /></button>
              <button className="icon-btn" title="Mark read" onClick={() => act("read", selRows)}><MailOpen size={15} /></button>
              <button className="icon-btn" title="Mark unread" onClick={() => act("unread", selRows)}><MailIcon size={15} /></button>
              <button className="icon-btn" title="Star" onClick={() => act("star", selRows)}><Star size={15} /></button>
              <button ref={bulkSnoozeRef} className="icon-btn" title="Snooze" onClick={() => setSnoozeBulk(true)}><Clock size={15} /></button>
              {snoozeBulk && (
                <Popover anchor={bulkSnoozeRef} onClose={() => setSnoozeBulk(false)} align="right">
                  <SnoozeMenu onPick={(u) => { snooze(selRows.flatMap((r) => r.ids), u); setSelected(new Set()); }} onClose={() => setSnoozeBulk(false)} />
                </Popover>
              )}
              <button className="icon-btn" title="Clear" onClick={() => setSelected(new Set())}><X size={15} /></button>
            </>
          ) : (
            <>
              {mode === "mail" && aiOn && (
                <button className="icon-btn" title="AI triage recent mail" onClick={enrich} disabled={enriching}>
                  {enriching ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
                </button>
              )}
              {mode === "inbox" && (
                <button className={cx("btn mr-1 h-6 text-[12px]", unreadOnly && "bg-selected")} onClick={() => setUnreadOnly((u) => !u)}>
                  Unread
                </button>
              )}
              <button
                className="icon-btn"
                title="Refresh"
                onClick={() => {
                  useStore.getState().setSyncing(true);
                  api.syncAll().catch(handleError).finally(() => useStore.getState().setSyncing(false));
                }}
              >
                <RefreshCw size={15} />
              </button>
              <button className="icon-btn max-[719px]:hidden" title="Compose (C)" onClick={() => openCompose()}><PenSquare size={15} /></button>
              <button className={cx("icon-btn max-[719px]:hidden", searchOpen && "active")} title="Search (/)" onClick={() => setSearch("", !searchOpen)}><Search size={15} /></button>
            </>
          )}
        </div>
      </div>

      {searchOpen && !(phoneUi && isMobile) && (
        <div className="px-5 pb-2 max-md:px-3 max-md:pt-1">
          <div className="flex items-center gap-2 rounded-lg border border-line-strong bg-sunken px-2.5 max-md:h-12 max-md:rounded-full max-md:border-0 max-md:pl-4 max-md:pr-1">
            <Search size={phoneUi ? 18 : 14} className="shrink-0 text-muted" />
            <input
              ref={searchRef}
              className="h-8 min-w-0 flex-1 bg-transparent outline-none"
              placeholder={phoneUi ? "Search mail" : "Search mail   (from:  is:unread  is:starred  has:attachment)"}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setSearch("", false)}
            />
            <button className="icon-btn size-6" onClick={() => setSearch("", false)}><X size={13} /></button>
          </div>
        </div>
      )}

      {mode === "mail" && !searching && (
        <div className="chips-scroll flex shrink-0 items-center gap-1 overflow-x-auto px-5 pb-2 max-md:px-3">
          {phoneUi && <button className="icon-btn shrink-0" aria-label="Refresh mail" title="Refresh mail" onClick={refreshNow} disabled={syncing}><RefreshCw size={15} className={syncing ? "spin" : ""} /></button>}
          {pill("needs", "Needs you", counts.needs)}
          {pill("vip", "VIP", counts.vip)}
          {pinnedTabs.map((n) => pill(`tag:${n}`, n, counts.tags[n]))}
          {pill("all", "All")}
        </div>
      )}

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto pb-6"
        onScroll={phoneUi ? (e) => document.documentElement.classList.toggle("fab-mini", e.currentTarget.scrollTop > 48) : undefined}
        onTouchStart={phoneUi ? onPullStart : undefined}
        onTouchMove={phoneUi ? onPullMove : undefined}
        onTouchEnd={phoneUi ? onPullEnd : undefined}
        onTouchCancel={phoneUi ? onPullCancel : undefined}
      >
        {phoneUi && (pulling || syncing) && (
          <div className="pointer-events-none sticky top-0 z-10 h-0">
            <div
              ref={pullEl}
              className="mx-auto grid size-10 place-items-center rounded-full bg-panel text-accent shadow-[0_2px_10px_rgba(0,0,0,0.25)]"
              style={pulling ? { transform: "translateY(-40px)", opacity: 0 } : { transform: "translateY(12px)", opacity: 1, transition: "transform 0.3s, opacity 0.3s" }}
            >
              <span className={cx("grid", !pulling && "spin")}>
                <RefreshCw size={18} />
              </span>
            </div>
          </div>
        )}
        {loading ? (
          <div className="grid h-40 place-items-center"><Spinner size={18} /></div>
        ) : rows.length === 0 ? (
          <Empty
            icon={searching ? <Search size={28} /> : <InboxIcon size={28} />}
            title={searching ? "No results" : accounts.length === 0 ? "No accounts yet" : mode === "mail" && mailView === "needs" ? "You're all caught up" : "Nothing here"}
            hint={searching ? "Try fewer words or another account." : accounts.length === 0 ? "Add an account to start reading mail." : undefined}
          >
            {accounts.length === 0 && (
              <button className="btn btn-primary mt-2" onClick={() => useStore.getState().go("settings", { settingsPage: "add-account" })}>Add account</button>
            )}
          </Empty>
        ) : (
          <>
            {groups.map((g) => (
              <section key={g.label}>
                <div className="px-5 pb-1 pt-3 text-[12px] font-semibold text-muted">{g.label}</div>
                {g.rows.map((r) => (
                  <Row
                    key={r.id}
                    r={r}
                    role={folderRole}
                    tags={tags}
                    isSent={isSent}
                    focused={rows[cursor]?.id === r.id}
                    checked={selected.has(r.id)}
                    anySelected={selected.size > 0}
                    onOpen={() => open(r)}
                    onToggle={() => toggle(r.id)}
                    onFocus={() => {
                      const i = rows.findIndex((x) => x.id === r.id);
                      if (i !== cursor) setCursor(i);
                    }}
                  />
                ))}
              </section>
            ))}
            {!searching && (
              <div className="grid place-items-center py-4">
                <button className="btn" disabled={more} onClick={loadOlder}>
                  {more ? <Loader2 size={13} className="spin" /> : null}
                  {canLoadMore ? "Show more" : "Load older from server"}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

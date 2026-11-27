import { useRef, useState } from "react";
import { Archive, CalendarClock, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronRight, Clock, FilePen, Folder as FolderIcon, Inbox, Mail, NotebookText, Plus, RefreshCw, Send, Settings, ShieldAlert, Star, Trash2 } from "lucide-react";
import { useStore, type Section } from "../lib/store";
import { api } from "../lib/api";
import { cx } from "../lib/util";
import { Avatar, MenuItem, Popover } from "./ui";

function Item({ icon, label, count, active, onClick, dim }: { icon: React.ReactNode; label: string; count?: number; active?: boolean; onClick: () => void; dim?: boolean }) {
  return (
    <button
      onClick={onClick}
      data-active={!!active}
      className={cx("relative flex h-[30px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left transition-colors [@media(pointer:coarse)]:h-11", active ? "bg-[var(--side-selected)] font-medium" : "hover:bg-[var(--side-hover)]", dim && !active && "text-muted")}
    >
      <span className={cx("grid w-4 place-items-center", active ? "text-fg" : "text-muted")}>{icon}</span>
      <span className="flex-1 truncate">{label}</span>
      {!!count && <span className="text-[11px] tabular-nums text-muted">{count}</span>}
    </button>
  );
}

const ROLE_ICON: Record<string, React.ReactNode> = {
  drafts: <FilePen size={15} />,
  sent: <Send size={15} />,
  archive: <Archive size={15} />,
  junk: <ShieldAlert size={15} />,
  trash: <Trash2 size={15} />,
};

export function Sidebar({ drawer }: { drawer?: boolean }) {
  const { accounts, folders, counts, section, folderSel, scopeAccount, setScope, go, activeTab, syncing, setSyncing, handleError, toast } = useStore();
  const [acctOpen, setAcctOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(true);
  const acctRef = useRef<HTMLButtonElement>(null);
  const home = activeTab === "home";
  const scoped = accounts.find((a) => a.id === scopeAccount);
  const inScope = (f: { accountId: string }) => !scopeAccount || f.accountId === scopeAccount;
  const inboxUnread = folders.filter((f) => f.role === "inbox" && inScope(f)).reduce((n, f) => n + f.unread, 0);
  const draftCount = folders.filter((f) => f.role === "drafts" && inScope(f)).reduce((n, f) => n + f.total, 0);
  const sys = ["drafts", "sent", "archive", "junk", "trash"];
  const custom = folders.filter((f) => inScope(f) && !f.role && scopeAccount);
  const me = scoped ?? accounts[0];

  const sync = async () => {
    setSyncing(true);
    try {
      await Promise.all([api.syncAll(), api.syncCalendarAll().catch(() => {}), api.syncTasksAll().catch(() => {})]);
      toast("Synced", { kind: "ok" });
    } catch (e) {
      handleError(e);
    } finally {
      setSyncing(false);
    }
  };

  const nav = (s: Section, label: string, icon: React.ReactNode, count?: number) => (
    <Item icon={icon} label={label} count={count} active={home && section === s} onClick={() => go(s)} />
  );

  return (
    <aside className={cx("flex shrink-0 flex-col px-2 pb-2", drawer ? "drawer-aside h-full w-full overflow-y-auto" : "w-[216px]")} style={drawer ? { paddingTop: "calc(var(--safe-t) + 8px)", paddingBottom: "calc(var(--safe-b) + 8px)" } : undefined}>
      <button
        ref={acctRef}
        onClick={() => setAcctOpen((o) => !o)}
        className="mb-3 flex h-10 items-center gap-2.5 rounded-xl border border-black/[0.06] bg-[var(--side-card)] px-2.5 text-left shadow-[0_1px_2px_rgba(15,23,42,0.06)] backdrop-blur-sm transition-colors hover:bg-[var(--side-selected)] dark:border-white/[0.08]"
      >
        {me ? <span className="grid size-[22px] shrink-0 place-items-center rounded-md text-[11px] font-bold text-white" style={{ background: scoped ? me.color : "#334155" }}>{(scoped ? me.name || me.email : "All")[0].toUpperCase()}</span> : <span className="size-[22px] rounded-md bg-strong" />}
        <span className="flex-1 truncate font-medium">{scoped ? scoped.email : accounts.length ? "All accounts" : "Add account"}</span>
        <ChevronDown size={14} className="text-muted" />
      </button>
      {acctOpen && (
        <Popover anchor={acctRef} onClose={() => setAcctOpen(false)} width={240}>
          <MenuItem icon={<Mail size={14} />} checked={!scopeAccount} onClick={() => { setScope(null); setAcctOpen(false); }}>
            All accounts
          </MenuItem>
          {accounts.map((a) => (
            <button key={a.id} className="menu-item" onClick={() => { setScope(a.id); setAcctOpen(false); }}>
              <span className="size-2 rounded-full" style={{ background: a.color }} />
              <span className="flex-1 truncate">{a.email}</span>
              {scopeAccount === a.id && <Check size={13} className="text-accent" />}
            </button>
          ))}
          <div className="menu-sep" />
          <MenuItem icon={<Plus size={14} />} onClick={() => { setAcctOpen(false); go("settings", { settingsPage: "add-account" }); }}>
            Add account
          </MenuItem>
          <MenuItem icon={<Settings size={14} />} onClick={() => { setAcctOpen(false); go("settings"); }}>
            Settings
          </MenuItem>
        </Popover>
      )}

      <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
        {nav("upnext", "Up next", <CalendarClock size={15} />)}
        {nav("inbox", "Inbox", <Inbox size={15} />, inboxUnread)}
        {nav("mail", "Mail", <Mail size={15} />, counts.needs)}
        {nav("calendar", "Calendar", <CalendarDays size={15} />)}
        {nav("tasks", "Tasks", <CheckCircle2 size={15} />)}
        {nav("notes", "Notes", <NotebookText size={15} />)}

        <button className="mt-3 flex h-6 items-center gap-1 px-2.5 text-[11px] font-medium uppercase tracking-wide text-subtle" onClick={() => setMoreOpen((o) => !o)}>
          {moreOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Folders
        </button>
        {moreOpen && (
          <>
            <Item
              icon={<Star size={15} />}
              label="Starred"
              active={home && section === "folder" && folderSel?.role === "starred"}
              onClick={() => go("folder", { folder: { accountId: scopeAccount, role: "starred", name: "Starred" } })}
            />
            <Item
              icon={<Clock size={15} />}
              label="Snoozed"
              active={home && section === "folder" && folderSel?.role === "snoozed"}
              onClick={() => go("folder", { folder: { accountId: scopeAccount, role: "snoozed", name: "Snoozed" } })}
            />
            {sys.map((r) => {
              const label = r === "junk" ? "Spam" : r[0].toUpperCase() + r.slice(1);
              const count = r === "drafts" ? draftCount : folders.filter((f) => f.role === r && inScope(f)).reduce((n, f) => n + f.unread, 0);
              return (
                <Item
                  key={r}
                  icon={ROLE_ICON[r]}
                  label={label}
                  count={count}
                  active={home && section === "folder" && folderSel?.role === r && folderSel.accountId === scopeAccount}
                  onClick={() => go("folder", { folder: { accountId: scopeAccount, role: r, name: label } })}
                />
              );
            })}
            {custom.map((f) => (
              <Item
                key={f.accountId + f.path}
                icon={<FolderIcon size={15} />}
                label={f.name}
                count={f.unread}
                active={home && section === "folder" && folderSel?.path === f.path && folderSel.accountId === f.accountId}
                onClick={() => go("folder", { folder: { accountId: f.accountId, path: f.path, name: f.name } })}
              />
            ))}
            {!scopeAccount && folders.some((f) => !f.role) && <div className="px-2.5 py-1 text-[11px] text-subtle">Pick an account to see its labels</div>}
          </>
        )}
      </nav>

      <div className="mt-2 flex items-center gap-2 rounded-xl px-1.5 py-1">
        <Avatar name={me?.name ?? "You"} email={me?.email ?? ""} size={24} color={me?.color} />
        <span className="flex-1 truncate font-medium">{me?.name || "Welcome"}</span>
        <button className="icon-btn" title="Sync now" onClick={sync}>
          <RefreshCw size={14} className={syncing ? "spin" : ""} />
        </button>
        <button className={cx("icon-btn", home && section === "settings" && "active")} title="Settings" onClick={() => go("settings")}>
          <Settings size={15} />
        </button>
      </div>
    </aside>
  );
}

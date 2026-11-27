import { useEffect, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ask } from "@tauri-apps/plugin-dialog";
import { Bell, Bot, Keyboard, KeyRound, Loader2, Mail, Palette, Plus, Star, Tags, Trash2, UserPlus, X } from "lucide-react";
import { api, type Account, type Contact, type TagRule } from "../lib/api";
import { useStore } from "../lib/store";
import { cx } from "../lib/util";
import { hasCustomChrome, isMac, isMaterial, isMobile, ui, useIsCompact } from "../lib/platform";
import { M3_SEEDS } from "../lib/m3theme";
import { AccountSetup } from "./AccountSetup";
import { Avatar, Kbd, Modal, Toggle } from "./ui";

const PAGES = [
  { id: "accounts", label: "Accounts", icon: <Mail size={15} /> },
  { id: "integrations", label: "Integrations", icon: <KeyRound size={15} /> },
  { id: "tags", label: "Tags & triage", icon: <Tags size={15} /> },
  { id: "ai", label: "AI", icon: <Bot size={15} /> },
  { id: "vip", label: "VIPs", icon: <Star size={15} /> },
  { id: "appearance", label: "Appearance", icon: <Palette size={15} /> },
  { id: "notifications", label: "Notifications", icon: <Bell size={15} /> },
  { id: "shortcuts", label: "Shortcuts", icon: <Keyboard size={15} /> },
];

function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line py-3">
      <div className="min-w-0 flex-1 basis-52">
        <div className="font-medium">{title}</div>
        {hint && <div className="max-w-[420px] text-[12px] text-muted">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

function EditAccount({ a, onClose }: { a: Account; onClose: () => void }) {
  const { refreshAccounts, handleError } = useStore();
  const [v, setV] = useState(a);
  const [pw, setPw] = useState("");
  const set = (p: Partial<Account>) => setV((x) => ({ ...x, ...p }));
  const save = async () => {
    try {
      await api.updateAccount(v, pw || undefined);
      await refreshAccounts();
      onClose();
    } catch (e) {
      handleError(e);
    }
  };
  return (
    <Modal title={a.email} onClose={onClose} width={560} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save}>Save</button></>}>
      <div className="space-y-3">
        <label className="block"><span className="mb-1 block text-[12px] text-muted">Display name</span><input className="field" value={v.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label className="block">
          <span className="mb-1 block text-[12px] text-muted">Signature</span>
          <textarea className="field" rows={4} value={v.signature} onChange={(e) => set({ signature: e.target.value })} />
        </label>
        <label className="flex items-center gap-3"><span className="text-[12px] text-muted">Color</span><input type="color" value={v.color} onChange={(e) => set({ color: e.target.value })} /></label>
        {v.auth === "password" && (
          <>
            <label className="block"><span className="mb-1 block text-[12px] text-muted">New password (leave blank to keep)</span><input className="field" type="password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
            <div className="grid grid-cols-[1fr_80px_110px] gap-2">
              <label><span className="mb-1 block text-[12px] text-muted">IMAP server</span><input className="field" value={v.imapHost} onChange={(e) => set({ imapHost: e.target.value })} /></label>
              <label><span className="mb-1 block text-[12px] text-muted">Port</span><input className="field" type="number" value={v.imapPort} onChange={(e) => set({ imapPort: Number(e.target.value) })} /></label>
              <label><span className="mb-1 block text-[12px] text-muted">Security</span><select className="field" value={v.imapSecurity} onChange={(e) => set({ imapSecurity: e.target.value })}><option value="ssl">SSL/TLS</option><option value="starttls">STARTTLS</option></select></label>
              <label><span className="mb-1 block text-[12px] text-muted">SMTP server</span><input className="field" value={v.smtpHost} onChange={(e) => set({ smtpHost: e.target.value })} /></label>
              <label><span className="mb-1 block text-[12px] text-muted">Port</span><input className="field" type="number" value={v.smtpPort} onChange={(e) => set({ smtpPort: Number(e.target.value) })} /></label>
              <label><span className="mb-1 block text-[12px] text-muted">Security</span><select className="field" value={v.smtpSecurity} onChange={(e) => set({ smtpSecurity: e.target.value })}><option value="ssl">SSL/TLS</option><option value="starttls">STARTTLS</option></select></label>
            </div>
            <label className="block"><span className="mb-1 block text-[12px] text-muted">Username</span><input className="field" value={v.username} onChange={(e) => set({ username: e.target.value })} /></label>
            <label className="flex items-center gap-2 text-[12px] text-muted">
              <input type="checkbox" checked={!!v.allowInsecure} onChange={(e) => set({ allowInsecure: e.target.checked })} />
              Accept self-signed / invalid certificates (self-hosted servers only)
            </label>
          </>
        )}
      </div>
    </Modal>
  );
}

function Accounts() {
  const { accounts, refreshAccounts, handleError, go } = useStore();
  const [edit, setEdit] = useState<Account | null>(null);
  const remove = async (a: Account) => {
    if (!(await ask(`Remove ${a.email}? Local copies of its mail will be deleted. Nothing is deleted on the server.`, { title: "Remove account", kind: "warning" }))) return;
    try {
      await api.removeAccount(a.id);
      await refreshAccounts();
    } catch (e) {
      handleError(e);
    }
  };
  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-[16px] font-semibold">Accounts</h2>
        <button className="btn btn-primary" onClick={() => go("settings", { settingsPage: "add-account" })}><UserPlus size={13} /> Add account</button>
      </div>
      {accounts.length === 0 && <p className="text-muted">No accounts yet.</p>}
      {accounts.map((a) => (
        <div key={a.id} className="mb-2 flex items-center gap-3 rounded-xl border border-line p-3">
          <Avatar name={a.name} email={a.email} color={a.color} size={34} />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{a.name || a.email}</div>
            <div className="truncate text-[12px] text-muted">{a.email} · {a.auth === "oauth" ? `${a.oauthProvider} OAuth` : "password"} · {a.imapHost}</div>
          </div>
          <button className="btn" onClick={() => setEdit(a)}>Edit</button>
          <button className="icon-btn" title="Remove" onClick={() => remove(a)}><Trash2 size={15} /></button>
        </div>
      ))}
      {edit && <EditAccount a={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function Integrations() {
  const { settings, setSetting, toast } = useStore();
  const [v, setV] = useState({ gid: settings["oauth.google.client_id"] ?? "", gsec: settings["oauth.google.client_secret"] ?? "", mid: settings["oauth.microsoft.client_id"] ?? "" });
  const save = async () => {
    await setSetting("oauth.google.client_id", v.gid.trim());
    await setSetting("oauth.google.client_secret", v.gsec.trim());
    await setSetting("oauth.microsoft.client_id", v.mid.trim());
    toast("Saved", { kind: "ok" });
  };
  return (
    <div className="space-y-6">
      <div>
        <h2 className="mb-1 text-[16px] font-semibold">OAuth sign-in & calendar sync</h2>
        <p className="text-muted">Gmail/Outlook sign-in, Google Calendar/Tasks and Microsoft Calendar/To Do use your own OAuth app, so your data never passes through anyone else's server. Redirect URI is the loopback address (http://127.0.0.1 or http://localhost, any port).</p>
      </div>
      <section className="space-y-2 rounded-xl border border-line p-4">
        <div className="font-semibold">Google</div>
        <p className="text-[12px] text-muted">Google Cloud Console → APIs & Services → Credentials → OAuth client ID (type: Desktop app). Enable the Gmail, Calendar and Tasks APIs. Scopes used: mail.google.com, calendar, tasks.</p>
        <button className="text-[12px] text-accent" onClick={() => openUrl("https://console.cloud.google.com/apis/credentials")}>Open Google Cloud Console</button>
        <input className="field" placeholder="Client ID" value={v.gid} onChange={(e) => setV({ ...v, gid: e.target.value })} />
        <input className="field" type="password" placeholder="Client secret" value={v.gsec} onChange={(e) => setV({ ...v, gsec: e.target.value })} />
      </section>
      <section className="space-y-2 rounded-xl border border-line p-4">
        <div className="font-semibold">Microsoft</div>
        <p className="text-[12px] text-muted">Azure Portal → App registrations → New registration (accounts in any directory and personal accounts). Add platform "Mobile and desktop" with redirect http://localhost. API permissions (delegated): IMAP.AccessAsUser.All, SMTP.Send, Calendars.ReadWrite, Tasks.ReadWrite, offline_access.</p>
        <button className="text-[12px] text-accent" onClick={() => openUrl("https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade")}>Open Azure App registrations</button>
        <input className="field" placeholder="Application (client) ID" value={v.mid} onChange={(e) => setV({ ...v, mid: e.target.value })} />
      </section>
      <button className="btn btn-primary" onClick={save}>Save</button>
    </div>
  );
}

function AI() {
  const { settings, setSetting, toast, handleError } = useStore();
  const [v, setV] = useState({ base: settings["ai.base_url"] ?? "", key: settings["ai.api_key"] ?? "", model: settings["ai.model"] ?? "" });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    await setSetting("ai.base_url", v.base.trim());
    await setSetting("ai.api_key", v.key.trim());
    await setSetting("ai.model", v.model.trim());
  };
  const test = async () => {
    setBusy(true);
    try {
      await save();
      const r = await api.aiRewrite("hello", "Reply with the single word: ok");
      toast(`AI responded: ${r.slice(0, 40)}`, { kind: "ok" });
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(false);
    }
  };
  const preset = (base: string, model: string) => setV({ ...v, base, model });
  return (
    <div className="space-y-4">
      <div>
        <h2 className="mb-1 text-[16px] font-semibold">AI assistant</h2>
        <p className="text-muted">Optional. Powers suggested next-step chips, thread summaries, reply drafts and rewriting. Works with any OpenAI-compatible endpoint. Message text is sent to the provider you configure; leave blank to stay fully local (rule-based tags only).</p>
      </div>
      <div className="flex gap-2">
        <button className="btn" onClick={() => preset("https://api.openai.com/v1", "gpt-4o-mini")}>OpenAI</button>
        <button className="btn" onClick={() => preset("https://api.anthropic.com/v1", "claude-3-5-haiku-latest")}>Anthropic</button>
        <button className="btn" onClick={() => preset("http://localhost:11434/v1", "llama3.2")}>Ollama (local)</button>
      </div>
      <label className="block"><span className="mb-1 block text-[12px] text-muted">Base URL</span><input className="field" placeholder="https://api.openai.com/v1" value={v.base} onChange={(e) => setV({ ...v, base: e.target.value })} /></label>
      <label className="block"><span className="mb-1 block text-[12px] text-muted">API key</span><input className="field" type="password" value={v.key} onChange={(e) => setV({ ...v, key: e.target.value })} /></label>
      <label className="block"><span className="mb-1 block text-[12px] text-muted">Model</span><input className="field" placeholder="gpt-4o-mini" value={v.model} onChange={(e) => setV({ ...v, model: e.target.value })} /></label>
      <div className="flex gap-2">
        <button className="btn btn-primary" onClick={async () => { await save(); toast("Saved", { kind: "ok" }); }}>Save</button>
        <button className="btn" onClick={test} disabled={busy}>{busy && <Loader2 size={13} className="spin" />} Test connection</button>
      </div>
    </div>
  );
}

function TagsPage() {
  const { tags, settings, setSetting, handleError, toast } = useStore();
  const [list, setList] = useState<TagRule[]>(tags);
  const pinned: string[] = settings["mail.tabs"] ? JSON.parse(settings["mail.tabs"]) : ["Sales", "Investors", "FYI"];
  const [tabs, setTabs] = useState<string[]>(pinned);
  const upd = (i: number, p: Partial<TagRule>) => setList((l) => l.map((t, j) => (j === i ? { ...t, ...p } : t)));
  const save = async () => {
    try {
      const clean = list.filter((t) => t.name.trim());
      await api.setTags(clean);
      await setSetting("mail.tabs", JSON.stringify(tabs.filter((n) => clean.some((t) => t.name === n))));
      useStore.setState({ tags: clean });
      toast("Tags saved and applied to existing mail", { kind: "ok" });
    } catch (e) {
      handleError(e);
    }
  };
  return (
    <div className="space-y-4">
      <div>
        <h2 className="mb-1 text-[16px] font-semibold">Tags & triage</h2>
        <p className="text-muted">Mail is tagged on your device using these rules (first match wins). Tags marked as tab appear as filters on the Mail screen. "FYI" mail never gets a suggested action.</p>
      </div>
      {list.map((t, i) => (
        <div key={i} className="space-y-2 rounded-xl border border-line p-3">
          <div className="flex items-center gap-2">
            <input type="color" value={t.color} onChange={(e) => upd(i, { color: e.target.value })} />
            <input className="field w-48" value={t.name} onChange={(e) => upd(i, { name: e.target.value })} />
            <label className="ml-auto flex items-center gap-2 text-muted"><Toggle checked={tabs.includes(t.name)} onChange={(c) => setTabs((x) => (c ? [...x, t.name] : x.filter((n) => n !== t.name)))} /> Tab</label>
            <button className="icon-btn" onClick={() => setList((l) => l.filter((_, j) => j !== i))}><X size={14} /></button>
          </div>
          <input className="field" placeholder="Keywords (comma separated)" value={t.keywords.join(", ")} onChange={(e) => upd(i, { keywords: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} />
          <input className="field" placeholder="Sender contains (comma separated)" value={t.senders.join(", ")} onChange={(e) => upd(i, { senders: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} />
        </div>
      ))}
      <div className="flex gap-2">
        <button className="btn" onClick={() => setList((l) => [...l, { name: "", color: "#3b82f6", senders: [], keywords: [] }])}><Plus size={13} /> Add tag</button>
        <button className="btn btn-primary" onClick={save}>Save</button>
      </div>
    </div>
  );
}

function VIPs() {
  const { handleError } = useStore();
  const [list, setList] = useState<Contact[]>([]);
  const [email, setEmail] = useState("");
  const load = () => api.listVips().then(setList).catch(handleError);
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="space-y-3">
      <h2 className="text-[16px] font-semibold">VIPs</h2>
      <p className="text-muted">Mail from VIPs shows up under the VIP tab.</p>
      <div className="flex gap-2">
        <input className="field" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={async (e) => { if (e.key === "Enter" && email.includes("@")) { await api.setVip(email.trim(), undefined, true); setEmail(""); load(); useStore.getState().refresh(); } }} />
        <button className="btn btn-primary" onClick={async () => { if (!email.includes("@")) return; await api.setVip(email.trim(), undefined, true); setEmail(""); load(); useStore.getState().refresh(); }}>Add</button>
      </div>
      {list.map((c) => (
        <div key={c.email} className="flex items-center gap-3 rounded-lg border border-line px-3 py-2">
          <Avatar name={c.name} email={c.email} size={24} />
          <span className="flex-1 truncate">{c.name || c.email} <span className="text-muted">{c.name && c.email}</span></span>
          <button className="icon-btn" onClick={async () => { await api.setVip(c.email, c.name, false); load(); useStore.getState().refresh(); }}><X size={14} /></button>
        </div>
      ))}
    </div>
  );
}

function Appearance() {
  const { settings, setSetting } = useStore();
  const theme = settings["theme"] ?? "system";
  const zoom = Number(settings["zoom"] ?? 100);
  return (
    <div>
      <h2 className="mb-2 text-[16px] font-semibold">Appearance</h2>
      <Row title="Theme">
        <div className="flex rounded-lg border border-line p-0.5">
          {["system", "light", "dark"].map((t) => (
            <button key={t} className={cx("h-6 rounded-md px-3 capitalize", theme === t ? "bg-selected font-medium" : "text-muted")} onClick={() => setSetting("theme", t)}>{t}</button>
          ))}
        </div>
      </Row>
      {(hasCustomChrome || isMac) && <Row title="Window material" hint="Mica is a soft, wallpaper-tinted sidebar (Windows 11). Acrylic is a light frosted blur of the windows behind. Solid turns it off.">
        <div className="flex rounded-lg border border-line p-0.5">
          {[["mica", "Mica"], ["acrylic", "Acrylic"], ["none", "Solid"]].map(([v, l]) => (
            <button key={v} className={cx("h-6 rounded-md px-3", (settings["material"] ?? "mica") === v ? "bg-selected font-medium" : "text-muted")} onClick={() => setSetting("material", v)}>{l}</button>
          ))}
        </div>
      </Row>}
      {isMaterial && (
        <Row title="Theme color" hint="Material You palette generated from this color.">
          <div className="grid grid-cols-5 gap-2.5">
            {M3_SEEDS.map((s) => (
              <button key={s} aria-label={s} className={cx("size-8 rounded-full border-2 transition-transform active:scale-90", (settings["m3.seed"] ?? M3_SEEDS[0]) === s ? "border-fg" : "border-transparent")} style={{ background: s }} onClick={() => setSetting("m3.seed", s)} />
            ))}
          </div>
        </Row>
      )}
      <Row title="Interface style" hint="Preview another platform's design language. Auto uses the native one.">
        <select
          className="field w-44"
          value={localStorage.getItem("dm.ui") ?? "auto"}
          onChange={(e) => {
            if (e.target.value === "auto") localStorage.removeItem("dm.ui");
            else localStorage.setItem("dm.ui", e.target.value);
            location.reload();
          }}
        >
          <option value="auto">Auto ({ui})</option>
          <option value="fluent">Fluent (Windows)</option>
          <option value="material">Material 3 (Android)</option>
          <option value="glass">Liquid Glass (Apple)</option>
        </select>
      </Row>
      <Row title="Interface size" hint="Scales the whole app.">
        <select className="field w-28" value={zoom} onChange={(e) => { setSetting("zoom", e.target.value); getCurrentWebview().setZoom(Number(e.target.value) / 100); }}>
          {[85, 90, 100, 110, 125, 150].map((z) => <option key={z} value={z}>{z}%</option>)}
        </select>
      </Row>
      <Row title="Always load remote images" hint="Off by default: remote images can reveal when you open a message.">
        <Toggle checked={settings["images.always"] === "true"} onChange={(b) => setSetting("images.always", String(b))} />
      </Row>
    </div>
  );
}

function Notifications() {
  const { settings, setSetting } = useStore();
  return (
    <div>
      <h2 className="mb-2 text-[16px] font-semibold">Notifications</h2>
      <Row title="New mail notifications" hint="Notify me when new unread mail arrives in an inbox.">
        <Toggle checked={settings["notifications"] !== "false"} onChange={(b) => setSetting("notifications", String(b))} />
      </Row>
      <Row title="Event reminders" hint="Notify 10 minutes before a calendar event.">
        <Toggle checked={settings["reminders"] !== "false"} onChange={(b) => setSetting("reminders", String(b))} />
      </Row>
    </div>
  );
}

const SHORTCUTS: [string, string][] = [
  ["Ctrl K", "Command palette"], ["C", "Compose"], ["/", "Search"], ["J / K", "Next / previous message"], ["Enter", "Open"], ["X", "Select"], ["E", "Archive"], ["#", "Trash"], ["!", "Mark as spam"], ["S", "Star"], ["U", "Toggle unread"], ["R", "Reply"], ["A", "Reply all"], ["F", "Forward"], ["G then I", "Go to Inbox"], ["G then M", "Go to Mail"], ["G then C", "Go to Calendar"], ["G then T", "Go to Tasks"], ["G then N", "Go to Notes"], ["Ctrl Enter", "Send"], ["Ctrl W", "Close tab"], ["Ctrl Tab", "Next tab"], ["Esc", "Close / clear"],
];

function Shortcuts() {
  return (
    <div>
      <h2 className="mb-3 text-[16px] font-semibold">Keyboard shortcuts</h2>
      <div className="grid grid-cols-2 gap-x-8">
        {SHORTCUTS.map(([k, d]) => (
          <div key={k} className="flex items-center justify-between border-b border-line py-2"><span>{d}</span><Kbd>{k}</Kbd></div>
        ))}
      </div>
    </div>
  );
}

export function SettingsView() {
  const { settingsPage, go } = useStore();
  const page = settingsPage;
  const compact = useIsCompact();
  return (
    <div className={cx("flex h-full", compact && "flex-col")}>
      <div className={cx("shrink-0", compact ? "chips-scroll flex gap-1 overflow-x-auto border-b border-line px-3 py-2" : "w-[200px] space-y-0.5 border-r border-line p-3")}>
        {!compact && <div className="px-2 pb-2 text-[15px] font-semibold">Settings</div>}
        {PAGES.filter((p) => !(p.id === "shortcuts" && isMobile)).map((p) => (
          <button key={p.id} ref={page === p.id && compact ? (el) => el?.scrollIntoView({ inline: "center", block: "nearest" }) : undefined} onClick={() => go("settings", { settingsPage: p.id })} className={cx("flex h-8 items-center gap-2.5 rounded-lg px-2.5 [@media(pointer:coarse)]:h-10", compact ? "shrink-0 whitespace-nowrap" : "w-full", page === p.id || (page === "add-account" && p.id === "accounts") ? "bg-selected font-medium" : "hover:bg-hover")}>
            <span className="text-muted">{p.icon}</span>
            {p.label}
          </button>
        ))}
      </div>
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[680px] px-4 py-5 md:px-8 md:py-8">
          {page === "accounts" && <Accounts />}
          {page === "add-account" && <AccountSetup compact onDone={() => go("settings", { settingsPage: "accounts" })} />}
          {page === "integrations" && <Integrations />}
          {page === "tags" && <TagsPage />}
          {page === "ai" && <AI />}
          {page === "vip" && <VIPs />}
          {page === "appearance" && <Appearance />}
          {page === "notifications" && <Notifications />}
          {page === "shortcuts" && <Shortcuts />}
        </div>
      </div>
    </div>
  );
}


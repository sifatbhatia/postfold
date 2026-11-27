import { create } from "zustand";
import { api, errText, type Account, type Addr, type Counts, type Folder, type Message, type OutAttachment, type TagRule, type ThreadRow } from "./api";

export type Section = "upnext" | "inbox" | "mail" | "calendar" | "tasks" | "notes" | "folder" | "settings";

export interface ComposeInit {
  accountId?: string;
  to?: Addr[];
  cc?: Addr[];
  bcc?: Addr[];
  subject?: string;
  bodyHtml?: string;
  inReplyTo?: string;
  references?: string;
  attachments?: OutAttachment[];
  draftId?: string;
  threadId?: string;
}

export interface Tab {
  id: string;
  kind: "home" | "thread" | "compose" | "note" | "event";
  title: string;
  data?: any;
  saving?: boolean;
}

export interface Toast {
  id: number;
  text: string;
  kind: "info" | "error" | "ok";
  undo?: () => void;
  action?: { label: string; run: () => void };
}

export interface FolderSel {
  accountId: string | null;
  path?: string;
  role?: string;
  name: string;
}

interface S {
  ready: boolean;
  accounts: Account[];
  folders: Folder[];
  settings: Record<string, string>;
  tags: TagRule[];
  counts: Counts;
  version: number;
  section: Section;
  folderSel: FolderSel | null;
  scopeAccount: string | null;
  mailView: string;
  search: string;
  searchOpen: boolean;
  tabs: Tab[];
  activeTab: string;
  toasts: Toast[];
  paletteOpen: boolean;
  navOpen: boolean;
  settingsPage: string;
  selected: Set<string>;
  syncing: boolean;
  composeSeq: number;

  init: () => Promise<void>;
  refresh: () => Promise<void>;
  refreshAccounts: () => Promise<void>;
  setSetting: (k: string, v: string) => Promise<void>;
  go: (s: Section, extra?: { folder?: FolderSel; settingsPage?: string }) => void;
  setScope: (a: string | null) => void;
  setMailView: (v: string) => void;
  setSearch: (q: string, open?: boolean) => void;
  openThread: (row: Pick<ThreadRow, "accountId" | "threadId" | "subject" | "id" | "folder">) => void;
  openCompose: (init?: ComposeInit) => void;
  openTab: (t: Tab) => void;
  closeTab: (id: string) => void;
  setActive: (id: string) => void;
  patchTab: (id: string, patch: Partial<Tab>) => void;
  toast: (text: string, opts?: Partial<Omit<Toast, "id" | "text">>) => void;
  dismissToast: (id: number) => void;
  setPalette: (o: boolean) => void;
  setNavOpen: (o: boolean) => void;
  setSelected: (s: Set<string>) => void;
  handleError: (e: unknown) => void;
  setSyncing: (b: boolean) => void;
}

let toastId = 1;

export const useStore = create<S>((set, get) => ({
  ready: false,
  accounts: [],
  folders: [],
  settings: {},
  tags: [],
  counts: { needs: 0, vip: 0, unread: 0, tags: {} },
  version: 0,
  section: "mail",
  folderSel: null,
  scopeAccount: null,
  mailView: "needs",
  search: "",
  searchOpen: false,
  tabs: [{ id: "home", kind: "home", title: "Mail" }],
  activeTab: "home",
  toasts: [],
  paletteOpen: false,
  navOpen: false,
  settingsPage: "accounts",
  selected: new Set(),
  syncing: false,
  composeSeq: 1,

  init: async () => {
    const [accounts, settings, tags] = await Promise.all([api.listAccounts(), api.getSettings(), api.getTags()]);
    set({ accounts, settings, tags, ready: true });
    await get().refresh();
  },

  refresh: async () => {
    const scope = get().scopeAccount;
    const [folders, counts] = await Promise.all([api.listFolders(), api.threadCounts(scope)]);
    set((s) => ({ folders, counts, version: s.version + 1 }));
  },

  refreshAccounts: async () => {
    const accounts = await api.listAccounts();
    set({ accounts });
    if (get().scopeAccount && !accounts.find((a) => a.id === get().scopeAccount)) set({ scopeAccount: null });
    await get().refresh();
  },

  setSetting: async (k, v) => {
    set((s) => ({ settings: { ...s.settings, [k]: v } }));
    await api.setSetting(k, v);
  },

  go: (section, extra) => {
    set((s) => ({
      navOpen: false,
      section,
      folderSel: extra?.folder ?? (section === "folder" ? s.folderSel : null),
      settingsPage: extra?.settingsPage ?? s.settingsPage,
      activeTab: "home",
      selected: new Set(),
      search: "",
      searchOpen: false,
    }));
    get().refresh().catch(() => {});
  },

  setScope: (a) => {
    set({ scopeAccount: a });
    get().refresh().catch(() => {});
  },
  setMailView: (v) => set({ mailView: v, selected: new Set() }),
  setSearch: (q, open) => set((s) => ({ search: q, searchOpen: open ?? s.searchOpen, activeTab: "home" })),

  openThread: (row) => {
    const id = `thread:${row.accountId}:${row.threadId}`;
    const exists = get().tabs.find((t) => t.id === id);
    if (exists) return set({ activeTab: id });
    set((s) => ({
      tabs: [...s.tabs, { id, kind: "thread", title: row.subject || "(no subject)", data: { accountId: row.accountId, threadId: row.threadId, rowId: row.id, folder: row.folder } }],
      activeTab: id,
    }));
  },

  openCompose: (init) => {
    const n = get().composeSeq;
    const id = `compose:${n}`;
    const acct = init?.accountId ?? get().scopeAccount ?? get().accounts[0]?.id;
    set((s) => ({
      composeSeq: n + 1,
      tabs: [...s.tabs, { id, kind: "compose", title: init?.subject || "New message", data: { ...init, accountId: acct } }],
      activeTab: id,
    }));
  },

  openTab: (t) =>
    set((s) => (s.tabs.find((x) => x.id === t.id) ? { activeTab: t.id } : { tabs: [...s.tabs, t], activeTab: t.id })),

  closeTab: (id) =>
    set((s) => {
      if (id === "home") return s;
      const idx = s.tabs.findIndex((t) => t.id === id);
      const tabs = s.tabs.filter((t) => t.id !== id);
      let active = s.activeTab;
      if (active === id) active = tabs[Math.max(0, idx - 1)]?.id ?? "home";
      return { tabs, activeTab: active };
    }),

  setActive: (id) => set({ activeTab: id }),
  patchTab: (id, patch) => set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) })),

  toast: (text, opts) => {
    const id = toastId++;
    set((s) => ({ toasts: [...s.toasts, { id, text, kind: "info", ...opts }] }));
    setTimeout(() => get().dismissToast(id), opts?.undo || opts?.action ? 7000 : opts?.kind === "error" ? 8000 : 3500);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  setPalette: (o) => set({ paletteOpen: o }),
  setNavOpen: (o) => set({ navOpen: o }),
  setSelected: (s) => set({ selected: s }),
  handleError: (e) => get().toast(errText(e), { kind: "error" }),
  setSyncing: (b) => set({ syncing: b }),
}));

export const tagColor = (tags: TagRule[], name: string) => tags.find((t) => t.name === name)?.color ?? "#94a3b8";

export type { Message };

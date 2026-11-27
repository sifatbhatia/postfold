import { invoke } from "@tauri-apps/api/core";

export interface Account {
  id: string;
  email: string;
  name: string;
  color: string;
  imapHost: string;
  imapPort: number;
  imapSecurity: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: string;
  username: string;
  auth: "password" | "oauth";
  oauthProvider: string;
  signature: string;
  position: number;
  allowInsecure: boolean;
}

export interface Addr {
  name: string;
  address: string;
}

export interface Folder {
  accountId: string;
  path: string;
  name: string;
  role: string;
  delim: string;
  unread: number;
  total: number;
}

export interface ThreadRow {
  id: string;
  accountId: string;
  folder: string;
  threadId: string;
  subject: string;
  snippet: string;
  fromName: string;
  fromAddr: string;
  to: Addr[];
  date: number;
  count: number;
  unreadCount: number;
  flagged: boolean;
  answered: boolean;
  hasAttach: boolean;
  tag: string;
  action: string;
  snoozedUntil: number;
  draft: boolean;
  ids: string[];
}

export interface ListQuery {
  accountId?: string | null;
  folder?: string | null;
  role?: string | null;
  view?: string;
  tag?: string | null;
  search?: string | null;
  limit?: number;
  offset?: number;
}

export interface Counts {
  needs: number;
  vip: number;
  unread: number;
  tags: Record<string, number>;
}

export interface Attachment {
  idx: number;
  filename: string;
  mime: string;
  size: number;
  inline: boolean;
}

export interface Message {
  id: string;
  accountId: string;
  folder: string;
  threadId: string;
  messageId: string;
  references: string;
  subject: string;
  from: Addr;
  to: Addr[];
  cc: Addr[];
  replyTo: string;
  date: number;
  seen: boolean;
  flagged: boolean;
  answered: boolean;
  draft: boolean;
  bodyText: string;
  bodyHtml: string;
  bodyLoaded: boolean;
  attachments: Attachment[];
  listUnsub: string;
}

export interface OutAttachment {
  filename: string;
  mime: string;
  path?: string;
  data?: string;
}

export interface Outgoing {
  accountId: string;
  to: Addr[];
  cc: Addr[];
  bcc: Addr[];
  subject: string;
  bodyText: string;
  bodyHtml: string;
  inReplyTo: string;
  references: string;
  attachments: OutAttachment[];
  draftId?: string | null;
}

export interface Contact {
  name: string;
  email: string;
  vip: boolean;
}

export interface TagRule {
  name: string;
  color: string;
  senders: string[];
  keywords: string[];
}

export interface CalendarRow {
  id: string;
  accountId: string;
  remoteId: string;
  name: string;
  color: string;
  visible: boolean;
  isPrimary: boolean;
  writable: boolean;
}

export interface Attendee {
  email: string;
  name: string;
  status: string;
}

export interface EventRow {
  id: string;
  accountId: string;
  calendarId: string;
  remoteId: string;
  title: string;
  description: string;
  location: string;
  start: number;
  end: number;
  allDay: boolean;
  attendees: Attendee[];
  meetUrl: string;
  status: string;
  addMeet: boolean;
}

export interface TaskList {
  id: string;
  accountId: string;
  remoteId: string;
  name: string;
}

export interface TaskRow {
  id: string;
  accountId: string;
  listId: string;
  remoteId: string;
  title: string;
  notes: string;
  due: number;
  done: boolean;
  priority: number;
  created: number;
  updated: number;
  sourceMessage: string;
}

export interface NoteRow {
  id: string;
  title: string;
  body: string;
  pinned: boolean;
  created: number;
  updated: number;
}

export const api = {
  autodiscover: (email: string) => invoke<Account>("autodiscover", { email }),
  listAccounts: () => invoke<Account[]>("list_accounts"),
  addAccount: (account: Partial<Account>, password: string) => invoke<Account>("add_account", { account, password }),
  oauthAddAccount: (provider: string, hint?: string) => invoke<Account>("oauth_add_account", { provider, hint }),
  updateAccount: (account: Account, password?: string) => invoke<Account>("update_account", { account, password }),
  removeAccount: (id: string) => invoke<void>("remove_account", { id }),
  syncAccount: (id: string, full = true) => invoke<void>("sync_account", { id, full }),
  syncAll: () => invoke<void>("sync_all"),

  listThreads: (query: ListQuery) => invoke<ThreadRow[]>("list_threads", { query }),
  threadCounts: (accountId?: string | null) => invoke<Counts>("thread_counts", { accountId }),
  listFolders: () => invoke<Folder[]>("list_folders"),
  getThread: (accountId: string, threadId: string, includeAll = false) => invoke<Message[]>("get_thread", { accountId, threadId, includeAll }),
  markRead: (ids: string[], read: boolean) => invoke<void>("mark_read", { ids, read }),
  markStarred: (ids: string[], starred: boolean) => invoke<void>("mark_starred", { ids, starred }),
  moveMessages: (ids: string[], dest: { role?: string; path?: string }) => invoke<void>("move_messages", { ids, dest }),
  snooze: (ids: string[], until: number) => invoke<void>("snooze_messages", { ids, until }),
  emptyFolder: (accountId: string, folder: string) => invoke<void>("empty_folder", { accountId, folder }),
  createFolder: (accountId: string, name: string) => invoke<void>("create_folder", { accountId, name }),
  deleteFolder: (accountId: string, path: string) => invoke<void>("delete_folder", { accountId, path }),
  loadOlder: (accountId: string, folder: string, count = 100) => invoke<number>("load_older", { accountId, folder, count }),
  refreshFolder: (accountId: string, folder: string) => invoke<void>("refresh_folder", { accountId, folder }),
  sendMail: (out: Outgoing) => invoke<void>("send_mail", { out }),
  saveDraft: (out: Outgoing) => invoke<string>("save_draft", { out }),
  discardDraft: (accountId: string, messageId: string) => invoke<void>("discard_draft", { accountId, messageId }),
  saveAttachment: (id: string, idx: number) => invoke<string>("save_attachment", { id, idx }),
  saveAttachmentAs: (id: string, idx: number) => invoke<string | null>("save_attachment_as", { id, idx }),
  pickAttachments: () => invoke<{ path: string; name: string }[]>("pick_attachments"),
  searchContacts: (q: string) => invoke<Contact[]>("search_contacts", { q }),
  listVips: () => invoke<Contact[]>("list_vips"),
  setVip: (email: string, name: string | undefined, vip: boolean) => invoke<void>("set_vip", { email, name, vip }),

  syncCalendarAll: () => invoke<void>("sync_calendar_all"),
  listCalendars: () => invoke<CalendarRow[]>("list_calendars"),
  setCalendarVisible: (id: string, visible: boolean) => invoke<void>("set_calendar_visible", { id, visible }),
  listEvents: (from: number, to: number) => invoke<EventRow[]>("list_events", { from, to }),
  saveEvent: (event: Partial<EventRow>) => invoke<EventRow>("save_event", { event }),
  deleteEvent: (id: string) => invoke<void>("delete_event", { id }),
  rsvpEvent: (id: string, response: "accept" | "decline" | "tentative") => invoke<void>("rsvp_event", { id, response }),

  syncTasksAll: () => invoke<void>("sync_tasks_all"),
  listTaskLists: () => invoke<TaskList[]>("list_task_lists"),
  listTasks: () => invoke<TaskRow[]>("list_tasks"),
  saveTask: (task: Partial<TaskRow>) => invoke<TaskRow>("save_task", { task }),
  deleteTask: (id: string) => invoke<void>("delete_task", { id }),

  listNotes: () => invoke<NoteRow[]>("list_notes"),
  saveNote: (note: Partial<NoteRow>) => invoke<NoteRow>("save_note", { note }),
  deleteNote: (id: string) => invoke<void>("delete_note", { id }),

  getSettings: () => invoke<Record<string, string>>("get_settings"),
  setSetting: (key: string, value: string) => invoke<void>("set_setting", { key, value }),
  getTags: () => invoke<TagRule[]>("get_tags"),
  setTags: (tags: TagRule[]) => invoke<void>("set_tags", { tags }),
  aiSummarize: (accountId: string, threadId: string) => invoke<string>("ai_summarize", { accountId, threadId }),
  aiDraftReply: (accountId: string, threadId: string, instruction: string, me: string) =>
    invoke<string>("ai_draft_reply", { accountId, threadId, instruction, me }),
  aiRewrite: (text: string, instruction: string) => invoke<string>("ai_rewrite", { text, instruction }),
  aiEnrich: (limit = 20) => invoke<number>("ai_enrich", { limit }),
  openPath: (path: string) => invoke<void>("open_path", { path }),
  revealPath: (path: string) => invoke<void>("reveal_path", { path }),
};

const friendly = (m: string) => {
  // Rust/IMAP debug formatting: pull the server's own message out of `info: Some("...")`.
  const info = m.match(/info:\s*Some\("((?:[^"\\]|\\.)*)"\)/);
  if (info) {
    const server = info[1].replace(/\\"/g, '"');
    if (/invalid (login|password|credentials)|authentication failed|credentials/i.test(server)) {
      return "The server rejected that login. Check the password — many providers need an app password instead of your usual one.";
    }
    return server;
  }
  if (/invalid (login|password|credentials)|authenticationfailed|authentication failed/i.test(m)) {
    return "The server rejected that login. Check the password — many providers need an app password instead of your usual one.";
  }
  // OAuth token endpoint errors carry a JSON body; surface the provider's own description.
  const oauthErr = m.match(/rejected the sign-in \(\d+\):\s*(\{.*)/s);
  if (oauthErr) {
    try {
      const j = JSON.parse(oauthErr[1]);
      if (j.error === "invalid_grant") return "That sign-in expired before it finished. Please try again.";
      if (j.error === "invalid_client") return "This build's Google/Microsoft app credentials were rejected. Check the client ID and secret in Settings, Integrations.";
      return j.error_description || j.error || m;
    } catch {
      return m;
    }
  }
  if (/error sending request|dns error|connection (refused|reset|closed)|timed out|network is unreachable|failed to lookup|token exchange network error/i.test(m)) return "Couldn't reach the server. Check your connection and try again.";
  if (/invalid certificate|certificate|unknownissuer/i.test(m)) return "The server's security certificate isn't trusted.";
  return m;
};
export const errText = (e: unknown) => friendly(typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e));

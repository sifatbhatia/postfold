import { api } from "./api";
import { useStore } from "./store";
import { textToHtml } from "./util";

const hidden = new Set<string>();
const listeners = new Set<() => void>();

export const isHidden = (ids: string[]) => ids.some((i) => hidden.has(i));
export const onHiddenChange = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};
const emit = () => listeners.forEach((f) => f());

export function deferAction(label: string, ids: string[], run: () => Promise<void>, delay = 5000) {
  const st = useStore.getState();
  ids.forEach((i) => hidden.add(i));
  emit();
  let cancelled = false;
  const timer = setTimeout(async () => {
    if (cancelled) return;
    try {
      await run();
    } catch (e) {
      useStore.getState().handleError(e);
    } finally {
      ids.forEach((i) => hidden.delete(i));
      emit();
      useStore.getState().refresh().catch(() => {});
    }
  }, delay);
  st.toast(label, {
    undo: () => {
      cancelled = true;
      clearTimeout(timer);
      ids.forEach((i) => hidden.delete(i));
      emit();
    },
  });
}

export type Mover = { ids: string[] };

export const archive = (ids: string[], n = 1) => deferAction(n > 1 ? `${n} conversations archived` : "Conversation archived", ids, () => api.moveMessages(ids, { role: "archive" }));
export const trash = (ids: string[], n = 1) => deferAction(n > 1 ? `${n} conversations moved to trash` : "Moved to trash", ids, () => api.moveMessages(ids, { role: "trash" }));
export const spam = (ids: string[]) => deferAction("Marked as spam", ids, () => api.moveMessages(ids, { role: "junk" }));
export const notSpam = (ids: string[]) => deferAction("Moved to inbox", ids, () => api.moveMessages(ids, { role: "inbox" }));
export const moveTo = (ids: string[], path: string, name: string) => deferAction(`Moved to ${name}`, ids, () => api.moveMessages(ids, { path }));

export async function openDraft(r: { accountId: string; threadId: string; ids: string[] }) {
  const st = useStore.getState();
  try {
    const msgs = await api.getThread(r.accountId, r.threadId, true);
    const m = msgs.find((x) => r.ids.includes(x.id)) ?? msgs[msgs.length - 1];
    if (!m) return;
    st.openCompose({
      accountId: m.accountId,
      to: m.to,
      cc: m.cc,
      subject: m.subject,
      bodyHtml: m.bodyHtml || textToHtml(m.bodyText),
      draftId: m.messageId,
      inReplyTo: undefined,
    });
  } catch (e) {
    st.handleError(e);
  }
}

export async function markRead(ids: string[], read: boolean) {
  const st = useStore.getState();
  try {
    await api.markRead(ids, read);
  } catch (e) {
    st.handleError(e);
  }
  st.refresh().catch(() => {});
}

export async function star(ids: string[], on: boolean) {
  const st = useStore.getState();
  try {
    await api.markStarred(ids, on);
  } catch (e) {
    st.handleError(e);
  }
  st.refresh().catch(() => {});
}

export async function snooze(ids: string[], until: number) {
  const st = useStore.getState();
  try {
    await api.snooze(ids, until);
    st.toast(`Snoozed until ${new Date(until * 1000).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}`);
  } catch (e) {
    st.handleError(e);
  }
  await st.refresh().catch(() => {});
}

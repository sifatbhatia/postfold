import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Archive, ChevronDown, Clock, CornerUpLeft, CornerUpRight, Download, FolderInput, Forward, ListPlus, Loader2, EllipsisVertical, MailOpen, MailX, MoreHorizontal, Paperclip, ReplyAll, Send, ShieldAlert, Sparkles, Star, Trash2 } from "lucide-react";
import { api, type Message } from "../lib/api";
import { useStore } from "../lib/store";
import { archive, markRead, moveTo, snooze, spam, star, trash } from "../lib/actions";
import { buildReply } from "../lib/compose";
import { cx, displayName, fmtBytes, fullTime, listTime, parseUnsub, textToHtml } from "../lib/util";
import { Avatar, MenuButton, MenuItem, Popover, Spinner } from "./ui";
import { MessageBody } from "./MessageBody";
import { isMobile, useIsCompact, useIsPhone } from "../lib/platform";
import { SnoozeMenu } from "./SnoozeMenu";

function AttachmentChip({ m, a }: { m: Message; a: Message["attachments"][number] }) {
  const [busy, setBusy] = useState(false);
  const handleError = useStore((s) => s.handleError);
  const openIt = async () => {
    setBusy(true);
    try {
      await api.openPath(await api.saveAttachment(m.id, a.idx));
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(false);
    }
  };
  const saveAs = async () => {
    setBusy(true);
    try {
      const p = await api.saveAttachmentAs(m.id, a.idx);
      if (!p) return;
      useStore.getState().toast(`Saved ${a.filename}`, { kind: "ok", action: { label: "Show", run: () => api.revealPath(p) } });
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex h-8 items-center gap-1 rounded-lg border border-line bg-sunken pl-2 pr-1">
      <button className="flex items-center gap-1.5" onClick={openIt} title="Open">
        {busy ? <Loader2 size={13} className="spin" /> : <Paperclip size={13} className="text-muted" />}
        <span className="max-w-[220px] truncate">{a.filename}</span>
        <span className="text-[11px] text-subtle">{fmtBytes(a.size)}</span>
      </button>
      <button className="icon-btn size-6" title="Save as…" onClick={saveAs}>
        <Download size={13} />
      </button>
    </div>
  );
}

/** One message can live in several folders (Inbox + Sent for mail to yourself, Gmail's All Mail). Show it once. */
function dedupe(list: Message[], prefer?: string): Message[] {
  const seen = new Map<string, number>();
  const out: Message[] = [];
  for (const m of list) {
    const k = m.messageId || m.id;
    const i = seen.get(k);
    if (i === undefined) {
      seen.set(k, out.length);
      out.push(m);
    } else if (m.folder === prefer && out[i].folder !== prefer) out[i] = m;
  }
  return out;
}

function MessageCard({ m, expanded, onToggle, onReply, last, phone }: { m: Message; expanded: boolean; onToggle: () => void; onReply: (mode: "reply" | "all" | "forward", m: Message) => void; last: boolean; phone: boolean }) {
  const { accounts, handleError } = useStore();
  const acct = accounts.find((a) => a.id === m.accountId);
  const [details, setDetails] = useState(false);
  const mine = accounts.some((a) => a.email.toLowerCase() === m.from.address.toLowerCase());
  const unsub = parseUnsub(m.listUnsub);
  const files = m.attachments.filter((a) => !a.inline);
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  const menu = (close: () => void) => (
    <>
      {phone && <MenuItem icon={<ReplyAll size={14} />} onClick={() => { onReply("all", m); close(); }}>Reply all</MenuItem>}
      {phone && <MenuItem icon={<CornerUpRight size={14} />} onClick={() => { onReply("forward", m); close(); }}>Forward</MenuItem>}
      {phone && <MenuItem icon={<Star size={14} />} onClick={() => { star([m.id], !m.flagged); close(); }}>{m.flagged ? "Unstar" : "Star"}</MenuItem>}
      <MenuItem icon={<MailOpen size={14} />} onClick={() => { markRead([m.id], false); close(); }}>Mark as unread</MenuItem>
      {unsub.url && <MenuItem icon={<MailX size={14} />} onClick={() => { openUrl(unsub.url!); close(); }}>Unsubscribe</MenuItem>}
      <MenuItem icon={<ShieldAlert size={14} />} onClick={() => { spam([m.id]); close(); }}>Report spam</MenuItem>
      <MenuItem icon={<Trash2 size={14} />} danger onClick={() => { trash([m.id]); close(); }}>Delete this message</MenuItem>
    </>
  );
  return (
    <div data-mid={m.id} className={cx(phone ? "border-b border-line/70 last:border-b-0" : "rounded-xl border border-line bg-panel", !expanded && !phone && "hover:bg-hover")}>
      <div className={cx("flex cursor-default gap-3", phone ? "items-center py-3" : "items-start px-4 py-3")} onClick={onToggle}>
        <Avatar name={m.from.name} email={m.from.address} size={phone ? 36 : 32} color={mine ? acct?.color : undefined} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className={cx("truncate font-semibold", !m.seen && "text-accent")}>{mine ? "You" : displayName(m.from)}</span>
            {!phone && <span className="truncate text-[12px] text-muted">{m.from.address}</span>}
            <span className="ml-auto shrink-0 text-[12px] text-muted" title={fullTime(m.date)}>{expanded && !phone ? fullTime(m.date) : listTime(m.date)}</span>
          </div>
          {expanded ? (
            <button className="flex max-w-full items-center gap-1 text-[12px] text-muted hover:text-fg" onClick={(e) => { stop(e); setDetails((d) => !d); }}>
              <span className="truncate">
                to {m.to.slice(0, 3).map(displayName).join(", ") || "undisclosed"}
                {m.to.length > 3 && ` +${m.to.length - 3}`}
                {m.cc.length > 0 && `, cc ${m.cc.length}`}
              </span>
              <ChevronDown size={11} className={cx("shrink-0", details && "rotate-180")} />
            </button>
          ) : (
            <div className="truncate text-[13px] text-muted">{m.bodyText.replace(/\s+/g, " ").slice(0, 160)}</div>
          )}
        </div>
        {expanded && (
          <div className={cx("flex shrink-0 items-center", phone && "-mr-2")} onClick={stop}>
            <button className="icon-btn" title="Reply" onClick={() => onReply("reply", m)}><CornerUpLeft size={phone ? 18 : 15} /></button>
            {!phone && <button className="icon-btn" title="Reply all" onClick={() => onReply("all", m)}><ReplyAll size={15} /></button>}
            {!phone && <button className="icon-btn" title="Forward" onClick={() => onReply("forward", m)}><CornerUpRight size={15} /></button>}
            {!phone && <button className="icon-btn" title="Star" onClick={() => star([m.id], !m.flagged)}><Star size={15} className={m.flagged ? "fill-warn text-warn" : ""} /></button>}
            <MenuButton align="right" trigger={(p) => <button ref={p.ref} className="icon-btn" title="More" onClick={p.onClick}>{phone ? <EllipsisVertical size={18} /> : <MoreHorizontal size={15} />}</button>}>
              {menu}
            </MenuButton>
          </div>
        )}
      </div>
      {expanded && details && (
        <div className={cx("selectable -mt-1 mb-2 space-y-0.5 text-[12px] text-muted", phone ? "pl-12" : "px-4 md:pl-[60px]")}>
          <div className="break-all">From: {m.from.name} &lt;{m.from.address}&gt;</div>
          <div className="break-all">To: {m.to.map((a) => a.address).join(", ")}</div>
          {m.cc.length > 0 && <div className="break-all">Cc: {m.cc.map((a) => a.address).join(", ")}</div>}
          <div>Date: {fullTime(m.date)}</div>
          <div>Folder: {m.folder}</div>
        </div>
      )}
      {expanded && (
        <div className={phone ? "pb-4" : "px-4 pb-4 md:pl-[60px]"}>
          {!m.bodyLoaded && !m.bodyText && !m.bodyHtml ? (
            <div className="flex items-center gap-2 text-muted"><Spinner /> Loading message…</div>
          ) : (
            <MessageBody html={m.bodyHtml} text={m.bodyText} sender={m.from.address} />
          )}
          {files.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {files.map((a) => <AttachmentChip key={a.idx} m={m} a={a} />)}
            </div>
          )}
          {last && unsub.url && !mine && (
            <button className="mt-3 text-[12px] text-muted underline hover:text-fg" onClick={() => openUrl(unsub.url!).catch(handleError)}>Unsubscribe from this sender</button>
          )}
        </div>
      )}
    </div>
  );
}

export function ThreadView({ tabId, accountId, threadId, rowFolder }: { tabId: string; accountId: string; threadId: string; rowFolder?: string }) {
  const { accounts, folders, version, settings, closeTab, openCompose, handleError, toast } = useStore();
  const [msgs, setMsgs] = useState<Message[] | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [summary, setSummary] = useState<string | null>(null);
  const [sumBusy, setSumBusy] = useState(false);
  const snoozeRef = useRef<HTMLButtonElement>(null);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [quick, setQuick] = useState("");
  const [quickBusy, setQuickBusy] = useState(false);
  const first = useRef(true);
  const scroller = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const [sheet, setSheet] = useState<null | "menu" | "snooze" | "move">(null);
  const phone = useIsPhone();
  // Phones and tablets: thread actions live in the app bar, Gmail-style. Desktop windows keep the in-content toolbar.
  const compact = useIsCompact() && isMobile;
  const aiOn = !!settings["ai.api_key"] || !!settings["ai.base_url"];

  useEffect(() => {
    let dead = false;
    api
      .getThread(accountId, threadId)
      .then((r) => {
        if (dead) return;
        setMsgs(r);
        if (first.current) {
          first.current = false;
          const shown = dedupe(r, rowFolder);
          const open = new Set<string>(shown.filter((m) => !m.seen).map((m) => m.id));
          if (shown.length) open.add(shown[shown.length - 1].id);
          setExpanded(open);
          const unseen = r.filter((m) => !m.seen).map((m) => m.id);
          if (unseen.length) markRead(unseen, true);
          // Long conversations open at the start of the latest message (not the very bottom); a single message opens at the top.
          if (shown.length > 1) {
            const lastId = shown[shown.length - 1].id;
            const jump = () => {
              const sc = scroller.current;
              const el = sc?.querySelector(`[data-mid="${CSS.escape(lastId)}"]`);
              if (sc && el) sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 8;
              return sc?.scrollTop ?? 0;
            };
            // Re-align once more after earlier expanded bodies finish sizing, unless the user already scrolled.
            setTimeout(() => {
              const at = jump();
              setTimeout(() => scroller.current?.scrollTop === at && jump(), 450);
            }, 60);
          }
        }
      })
      .catch(handleError);
    return () => {
      dead = true;
    };
  }, [accountId, threadId, version]); // eslint-disable-line react-hooks/exhaustive-deps

  const view = useMemo(() => (msgs ? dedupe(msgs, rowFolder) : null), [msgs, rowFolder]);
  const subject = view?.[view.length - 1]?.subject || view?.[0]?.subject || "";
  const acct = accounts.find((a) => a.id === accountId);
  const lastMsg = view?.[view.length - 1];

  const actIds = useCallback(() => {
    if (!msgs) return [];
    const inFolder = msgs.filter((m) => m.folder === rowFolder);
    return (inFolder.length ? inFolder : msgs).map((m) => m.id);
  }, [msgs, rowFolder]);

  const doReply = useCallback(
    async (mode: "reply" | "all" | "forward", m?: Message) => {
      const target = m ?? lastMsg;
      if (!target) return;
      const init = await buildReply(target, mode, accounts);
      openCompose(init);
    },
    [lastMsg, accounts, openCompose],
  );

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (useStore.getState().activeTab !== tabId) return;
      const t = e.target as HTMLElement;
      if (t?.closest?.("input,textarea,[contenteditable=true],select") || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "r") doReply("reply");
      else if (e.key === "a") doReply("all");
      else if (e.key === "f") doReply("forward");
      else if (e.key === "e") { archive(actIds()); closeTab(tabId); }
      else if (e.key === "#" || e.key === "Delete") { trash(actIds()); closeTab(tabId); }
      else if (e.key === "s") star(actIds(), !(msgs ?? []).every((m) => m.flagged));
      else if (e.key === "u") { markRead(lastMsg ? [lastMsg.id] : [], false); closeTab(tabId); }
      else if (e.key === "Escape") closeTab(tabId);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [tabId, doReply, actIds, msgs, lastMsg, closeTab]);

  const summarize = async () => {
    setSumBusy(true);
    try {
      setSummary(await api.aiSummarize(accountId, threadId));
    } catch (e) {
      handleError(e);
    } finally {
      setSumBusy(false);
    }
  };

  const toTask = async () => {
    try {
      await api.saveTask({ title: subject || "Follow up", notes: lastMsg ? `From ${displayName(lastMsg.from)}: ${lastMsg.bodyText.slice(0, 200)}` : "", sourceMessage: lastMsg?.id ?? "", listId: "local" });
      toast("Task created", { kind: "ok", action: { label: "View", run: () => useStore.getState().go("tasks") } });
    } catch (e) {
      handleError(e);
    }
  };

  const quickSend = async () => {
    if (!lastMsg || !quick.trim()) return;
    setQuickBusy(true);
    try {
      const init = await buildReply(lastMsg, "reply", accounts);
      const html = `${textToHtml(quick)}${init.bodyHtml ?? ""}`;
      await api.sendMail({
        accountId: init.accountId!,
        to: init.to ?? [],
        cc: init.cc ?? [],
        bcc: [],
        subject: init.subject ?? "",
        bodyText: quick,
        bodyHtml: html,
        inReplyTo: init.inReplyTo ?? "",
        references: init.references ?? "",
        attachments: [],
      });
      setQuick("");
      toast("Reply sent", { kind: "ok" });
      useStore.getState().refresh();
    } catch (e) {
      handleError(e);
    } finally {
      setQuickBusy(false);
    }
  };

  const draftReply = async () => {
    if (!lastMsg || !acct) return;
    setQuickBusy(true);
    try {
      setQuick(await api.aiDraftReply(accountId, threadId, quick, acct.name || acct.email));
    } catch (e) {
      handleError(e);
    } finally {
      setQuickBusy(false);
    }
  };

  const accountFolders = folders.filter((f) => f.accountId === accountId && f.role !== "drafts");

  if (!msgs) return <div className="grid h-full place-items-center"><Spinner size={18} /></div>;
  if (msgs.length === 0) return <div className="grid h-full place-items-center text-muted">This conversation no longer exists.</div>;

  const allStarred = msgs.every((m) => m.flagged);
  const replyName = lastMsg ? displayName(lastMsg.from).split(/\s+[-–|·]\s+|,/)[0].slice(0, 28) : "";
  const leave = (fn: (ids: string[]) => unknown) => {
    fn(actIds());
    closeTab(tabId);
  };
  const moveMenu = (close: () => void) => (
    <div className="max-h-72 overflow-auto">
      {accountFolders.map((f) => (
        <MenuItem key={f.path} onClick={() => { moveTo(actIds(), f.path, f.name); closeTab(tabId); close(); }}>{f.name}</MenuItem>
      ))}
    </div>
  );

  const appbarActions = compact ? (
    <div className="fixed right-0 z-[31] flex items-center gap-0.5" style={{ top: "var(--safe-t, 0px)", height: "calc(var(--appbar-h, 48px) - var(--safe-t, 0px))", paddingRight: "calc(var(--safe-r, 0px) + 4px)" }}>
            <button className="icon-btn" title="Archive" onClick={() => leave(archive)}><Archive size={18} /></button>
            <button className="icon-btn" title="Delete" onClick={() => leave(trash)}><Trash2 size={18} /></button>
            <button className="icon-btn" title="Mark unread" onClick={() => { markRead(lastMsg ? [lastMsg.id] : [], false); closeTab(tabId); }}><MailOpen size={18} /></button>
            <button ref={moreRef} className="icon-btn" title="More" onClick={() => setSheet(sheet ? null : "menu")}><EllipsisVertical size={18} /></button>
            {sheet && (
              <Popover anchor={moreRef} onClose={() => setSheet(null)} align="right" width={sheet === "menu" ? 220 : undefined}>
                {sheet === "menu" && (
                  <>
                    <MenuItem icon={<Clock size={14} />} onClick={() => setSheet("snooze")}>Snooze…</MenuItem>
                    <MenuItem icon={<FolderInput size={14} />} onClick={() => setSheet("move")}>Move to…</MenuItem>
                    <MenuItem icon={<ListPlus size={14} />} onClick={() => { toTask(); setSheet(null); }}>Create task</MenuItem>
                    {aiOn && <MenuItem icon={<Sparkles size={14} />} onClick={() => { summarize(); setSheet(null); }}>Summarize</MenuItem>}
                    <MenuItem icon={<ShieldAlert size={14} />} onClick={() => leave(spam)}>Report spam</MenuItem>
                  </>
                )}
                {sheet === "snooze" && <SnoozeMenu onPick={(u) => { snooze(actIds(), u); closeTab(tabId); }} onClose={() => setSheet(null)} />}
                {sheet === "move" && moveMenu(() => setSheet(null))}
              </Popover>
            )}
    </div>
  ) : null;

  return (
    <div className="flex h-full min-w-0 flex-col">
      {appbarActions}
      {!compact && (
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-line px-6 py-3">
          <div className="min-w-0">
            <h1 className="selectable truncate text-[17px] font-semibold">{subject || "(no subject)"}</h1>
            <div className="mt-0.5 flex items-center gap-2 text-[12px] text-muted">
              <span>{view?.length} message{(view?.length ?? 0) > 1 ? "s" : ""}</span>
              {acct && <><span>·</span><span className="flex items-center gap-1"><span className="size-1.5 rounded-full" style={{ background: acct.color }} />{acct.email}</span></>}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button className="icon-btn" title="Archive (E)" onClick={() => leave(archive)}><Archive size={15} /></button>
            <button className="icon-btn" title="Trash (#)" onClick={() => leave(trash)}><Trash2 size={15} /></button>
            <button className="icon-btn" title="Spam" onClick={() => leave(spam)}><ShieldAlert size={15} /></button>
            <button ref={snoozeRef} className="icon-btn" title="Snooze" onClick={() => setSnoozeOpen(true)}><Clock size={15} /></button>
            {snoozeOpen && (
              <Popover anchor={snoozeRef} onClose={() => setSnoozeOpen(false)} align="right">
                <SnoozeMenu onPick={(u) => { snooze(actIds(), u); closeTab(tabId); }} onClose={() => setSnoozeOpen(false)} />
              </Popover>
            )}
            <button className="icon-btn" title="Star (S)" onClick={() => star(actIds(), !allStarred)}><Star size={15} className={allStarred ? "fill-warn text-warn" : ""} /></button>
            <button className="icon-btn" title="Create task" onClick={toTask}><ListPlus size={15} /></button>
            <MenuButton align="right" trigger={(p) => <button ref={p.ref} className="icon-btn" title="Move to…" onClick={p.onClick}><FolderInput size={15} /></button>}>
              {moveMenu}
            </MenuButton>
            {aiOn && (
              <button className="icon-btn" title="Summarize with AI" onClick={summarize} disabled={sumBusy}>
                {sumBusy ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
              </button>
            )}
          </div>
        </div>
      )}

      <div ref={scroller} className={cx("min-h-0 flex-1 overflow-y-auto", compact ? "px-4 pb-6 pt-1" : "px-6 py-4")}>
        <div className={cx("mx-auto flex max-w-[860px] flex-col", !phone && "gap-2")}>
          {compact && (
            <div className="flex items-start gap-2 py-2">
              <div className="min-w-0 flex-1">
                <h1 className="selectable text-[20px] font-semibold leading-snug tracking-tight">{subject || "(no subject)"}</h1>
                {accounts.length > 1 && acct && (
                  <div className="mt-1 flex items-center gap-1.5 text-[12px] text-muted"><span className="size-1.5 rounded-full" style={{ background: acct.color }} />{acct.email}</div>
                )}
              </div>
              <button className="icon-btn -mr-2 shrink-0" title={allStarred ? "Unstar" : "Star"} onClick={() => star(actIds(), !allStarred)}>
                <Star size={20} className={allStarred ? "fill-warn text-warn" : "text-muted"} />
              </button>
            </div>
          )}
          {(summary || sumBusy) && (
            <div className="selectable my-2 whitespace-pre-wrap rounded-xl border border-accent/30 bg-accent/5 px-4 py-3">
              <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold text-accent">{sumBusy ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />} Summary</div>
              {summary}
            </div>
          )}
          {(view ?? []).map((m, i, arr) => (
            <MessageCard
              key={m.id}
              m={m}
              phone={phone}
              last={i === arr.length - 1}
              expanded={expanded.has(m.id)}
              onToggle={() => setExpanded((s) => { const n = new Set(s); n.has(m.id) ? n.delete(m.id) : n.add(m.id); return n; })}
              onReply={doReply}
            />
          ))}

          {phone ? (
            <div className="mt-2">
              <div className="flex items-end gap-1 rounded-[24px] bg-sunken py-1 pl-4 pr-1">
                <textarea
                  className="max-h-40 min-h-[44px] flex-1 resize-none bg-transparent py-3 leading-snug outline-none"
                  placeholder={`Reply to ${replyName}…`}
                  value={quick}
                  rows={1}
                  onChange={(e) => {
                    setQuick(e.target.value);
                    e.target.style.height = "auto";
                    e.target.style.height = `${e.target.scrollHeight}px`;
                  }}
                />
                <button className="icon-btn mb-0.5 shrink-0 bg-accent text-accent-fg disabled:opacity-40" title="Send" disabled={!quick.trim() || quickBusy} onClick={quickSend}>
                  {quickBusy ? <Loader2 size={18} className="spin" /> : <Send size={18} />}
                </button>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2">
                <button className="btn px-2!" onClick={() => doReply("reply")}><CornerUpLeft size={15} /> Reply</button>
                <button className="btn px-2!" onClick={() => doReply("all")}><ReplyAll size={15} /> All</button>
                <button className="btn px-2!" onClick={() => doReply("forward")}><Forward size={15} /> Forward</button>
              </div>
              {aiOn && (
                <button className="btn mt-2 w-full" onClick={draftReply} disabled={quickBusy}><Sparkles size={14} /> Draft a reply with AI</button>
              )}
            </div>
          ) : (
            <div className="mt-2 rounded-xl border border-line bg-panel p-3">
              <textarea
                className="field min-h-[64px] border-0 bg-transparent px-1 focus:shadow-none"
                placeholder={`Reply to ${replyName}…`}
                value={quick}
                rows={3}
                onChange={(e) => setQuick(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) quickSend();
                }}
              />
              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="chips-scroll flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                  <button className="btn" onClick={() => doReply("reply")}><CornerUpLeft size={13} /> Reply</button>
                  <button className="btn" onClick={() => doReply("all")}><ReplyAll size={13} /> Reply all</button>
                  <button className="btn" onClick={() => doReply("forward")}><Forward size={13} /> Forward</button>
                  {aiOn && (
                    <button className="btn" onClick={draftReply} disabled={quickBusy} title="Draft a reply with AI (type an instruction first)">
                      <Sparkles size={13} /> Draft
                    </button>
                  )}
                </div>
                <button className="btn btn-primary shrink-0" disabled={!quick.trim() || quickBusy} onClick={quickSend}>
                  {quickBusy ? <Loader2 size={13} className="spin" /> : <Send size={13} />} Send
                </button>
              </div>
            </div>
          )}
          <div className="h-6" />
        </div>
      </div>
    </div>
  );
}

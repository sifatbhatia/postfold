import { useCallback, useEffect, useRef, useState } from "react";
import DOMPurify from "dompurify";
import { ask } from "@tauri-apps/plugin-dialog";
import { isMobile, useIsCompact, useIsPhone } from "../lib/platform";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { Bold, Italic, Link2, List, ListOrdered, Loader2, Paperclip, Quote, RemoveFormatting, Send, Sparkles, Strikethrough, Trash2, Underline, X } from "lucide-react";
import { api, type Addr, type OutAttachment } from "../lib/api";
import { useStore, type ComposeInit } from "../lib/store";
import { sigHtml } from "../lib/compose";
import { cx, htmlToText, isEmail, textToHtml } from "../lib/util";
import { MenuButton, MenuItem } from "./ui";
import { RecipientInput } from "./RecipientInput";

const MIME: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", txt: "text/plain", csv: "text/csv", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", zip: "application/zip", json: "application/json", html: "text/html", mp3: "audio/mpeg", mp4: "video/mp4", ics: "text/calendar" };
const mimeOf = (name: string) => MIME[name.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";
const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

export function Composer({ tabId, init }: { tabId: string; init: ComposeInit }) {
  const { accounts, settings, closeTab, patchTab, handleError, toast, refresh } = useStore();
  const phone = useIsPhone();
  const compactUi = useIsCompact();
  const barMode = isMobile && compactUi;
  const [accountId, setAccountId] = useState(init.accountId ?? accounts[0]?.id ?? "");
  const [to, setTo] = useState<Addr[]>(init.to ?? []);
  const [cc, setCc] = useState<Addr[]>(init.cc ?? []);
  const [bcc, setBcc] = useState<Addr[]>(init.bcc ?? []);
  const [showCc, setShowCc] = useState((init.cc?.length ?? 0) > 0);
  const [showBcc, setShowBcc] = useState(false);
  const [subject, setSubject] = useState(init.subject ?? "");
  const [atts, setAtts] = useState<OutAttachment[]>(init.attachments ?? []);
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState("");
  const [linkOpen, setLinkOpen] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const editor = useRef<HTMLDivElement>(null);
  const draftId = useRef<string | undefined>(init.draftId);
  const dirty = useRef(false);
  const saving = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sendTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const linkInput = useRef<HTMLInputElement>(null);
  const savedRange = useRef<Range | null>(null);
  const acct = accounts.find((a) => a.id === accountId);
  const aiOn = !!settings["ai.api_key"] || !!settings["ai.base_url"];

  // The caret line is an empty <div><br></div> (signature/quote below it), so :empty never matches; flag it ourselves.
  const syncEmpty = () => {
    const ed = editor.current;
    const f = ed?.firstChild;
    ed?.setAttribute("data-empty", String(!!f && f.nodeName === "DIV" && !f.textContent && !(f as HTMLElement).querySelector("img")));
  };

  useEffect(() => {
    if (!editor.current) return;
    editor.current.innerHTML = init.bodyHtml ?? `<div><br></div>${sigHtml(acct)}`;
    syncEmpty();
    if (!init.to?.length) return;
    const r = document.createRange();
    r.setStart(editor.current, 0);
    r.collapse(true);
    const s = getSelection();
    s?.removeAllRanges();
    s?.addRange(r);
    editor.current.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const outgoing = useCallback(() => {
    const html = editor.current?.innerHTML ?? "";
    return {
      accountId,
      to,
      cc,
      bcc,
      subject,
      bodyText: htmlToText(html),
      bodyHtml: `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#1b1f26">${html}</div>`,
      inReplyTo: init.inReplyTo ?? "",
      references: init.references ?? "",
      attachments: atts,
      draftId: draftId.current ?? null,
    };
  }, [accountId, to, cc, bcc, subject, atts, init.inReplyTo, init.references]);

  const hasContent = () => to.length + cc.length + bcc.length > 0 || subject.trim() !== "" || atts.length > 0 || (editor.current?.innerText.replace(sigText(), "").trim() ?? "") !== "";
  const sigText = () => (acct?.signature?.trim() ? acct.signature : "\u0000");

  const saveDraftNow = useCallback(async () => {
    if (saving.current || sending || !dirty.current || !hasContent()) return;
    saving.current = true;
    dirty.current = false;
    patchTab(tabId, { saving: true });
    setStatus("Saving…");
    try {
      draftId.current = await api.saveDraft(outgoing());
      setStatus("Draft saved");
    } catch (e) {
      setStatus("Couldn't save draft");
      dirty.current = true;
      console.warn(e);
    } finally {
      saving.current = false;
      patchTab(tabId, { saving: false });
    }
  }, [outgoing, patchTab, tabId, sending]); // eslint-disable-line react-hooks/exhaustive-deps

  const touch = useCallback(() => {
    syncEmpty();
    dirty.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(saveDraftNow, 3000);
  }, [saveDraftNow]);

  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    touch();
    patchTab(tabId, { title: subject.trim() || "New message" });
  }, [to, cc, bcc, subject, atts, accountId]); // eslint-disable-line react-hooks/exhaustive-deps

  const latestSave = useRef(saveDraftNow);
  latestSave.current = saveDraftNow;
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (dirty.current) latestSave.current();
    },
    [],
  );

  useEffect(() => {
    let un: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent((e) => {
        if (useStore.getState().activeTab !== tabId || e.payload.type !== "drop") return;
        addPaths(e.payload.paths);
      })
      .then((f) => (un = f));
    return () => un?.();
  }, [tabId]); // eslint-disable-line react-hooks/exhaustive-deps

  const addPaths = (paths: string[]) =>
    setAtts((a) => [...a, ...paths.filter((p) => !a.some((x) => x.path === p)).map((p) => ({ filename: baseName(p), mime: mimeOf(p), path: p }))]);

  const fileInput = useRef<HTMLInputElement>(null);
  const attach = async () => {
    if (isMobile) return fileInput.current?.click();
    try {
      const picked = await api.pickAttachments();
      if (picked.length) setAtts((a) => [...a, ...picked.filter((f) => !a.some((x) => x.path === f.path)).map((f) => ({ filename: f.name, mime: mimeOf(f.name), path: f.path }))]);
    } catch (e) {
      useStore.getState().handleError(e);
    }
  };
  const onFiles = async (files: FileList | null) => {
    if (!files) return;
    const read = (f: File) =>
      new Promise<OutAttachment>((res, rej) => {
        const r = new FileReader();
        r.onerror = () => rej(r.error);
        r.onload = () => res({ filename: f.name, mime: f.type || mimeOf(f.name), data: String(r.result).split(",")[1] ?? "" });
        r.readAsDataURL(f);
      });
    try {
      const added = await Promise.all([...files].map(read));
      setAtts((a) => [...a, ...added]);
    } catch (e) {
      useStore.getState().handleError(e);
    }
    if (fileInput.current) fileInput.current.value = "";
  };

  const exec = (cmd: string, val?: string) => {
    editor.current?.focus();
    document.execCommand(cmd, false, val);
    touch();
  };

  const openLink = () => {
    const sel = getSelection();
    savedRange.current = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
    setLinkOpen(true);
    setTimeout(() => linkInput.current?.focus(), 0);
  };
  const applyLink = (url: string) => {
    setLinkOpen(false);
    if (!url.trim()) return;
    editor.current?.focus();
    const s = getSelection();
    if (savedRange.current) {
      s?.removeAllRanges();
      s?.addRange(savedRange.current);
    }
    const href = /^(https?:|mailto:)/i.test(url) ? url : `https://${url}`;
    if (s && s.isCollapsed) document.execCommand("insertHTML", false, `<a href="${href}">${href}</a>`);
    else document.execCommand("createLink", false, href);
    touch();
  };

  const doSend = async () => {
    const all = [...to, ...cc, ...bcc];
    if (!all.length) return toast("Add at least one recipient", { kind: "error" });
    const bad = all.find((a) => !isEmail(a.address));
    if (bad) return toast(`"${bad.address}" is not a valid address`, { kind: "error" });
    if (!subject.trim() && !(await ask("Send this message without a subject?", { title: "No subject", kind: "warning" }))) return;
    setSending(true);
    clearTimeout(timer.current);
    patchTab(tabId, { saving: true });
    const out = outgoing();
    let cancelled = false;
    toast("Sending…", {
      undo: () => {
        cancelled = true;
        clearTimeout(sendTimer.current);
        setSending(false);
        patchTab(tabId, { saving: false });
      },
    });
    sendTimer.current = setTimeout(async () => {
      if (cancelled) return;
      try {
        await api.sendMail(out);
        dirty.current = false;
        toast("Message sent", { kind: "ok" });
        closeTab(tabId);
        refresh().catch(() => {});
      } catch (e) {
        handleError(e);
        setSending(false);
        patchTab(tabId, { saving: false });
      }
    }, 5000);
  };

  const discard = async () => {
    if (hasContent() && !(await ask("Discard this draft?", { title: "Discard", kind: "warning" }))) return;
    clearTimeout(timer.current);
    dirty.current = false;
    if (draftId.current) api.discardDraft(accountId, draftId.current).catch(() => {});
    closeTab(tabId);
  };

  const rewrite = async (instruction: string) => {
    const ed = editor.current;
    if (!ed) return;
    const clone = ed.cloneNode(true) as HTMLElement;
    const tail: string[] = [];
    clone.querySelectorAll("blockquote, [data-sig]").forEach((n) => {
      const prev = n.previousElementSibling;
      if (n.tagName === "BLOCKQUOTE" && prev && /^On .* wrote:$/s.test(prev.textContent?.trim() ?? "")) {
        tail.push(prev.outerHTML);
        prev.remove();
      }
      tail.push(n.outerHTML);
      n.remove();
    });
    const text = htmlToText(clone.innerHTML);
    if (!text) return toast("Write something first", { kind: "error" });
    setAiBusy(true);
    try {
      const res = await api.aiRewrite(text, instruction);
      ed.innerHTML = `${textToHtml(res)}<br>${tail.join("")}`;
      touch();
    } catch (e) {
      handleError(e);
    } finally {
      setAiBusy(false);
    }
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (useStore.getState().activeTab !== tabId) return;
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        if (!sending) doSend();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  const tb = (icon: React.ReactNode, title: string, onClick: () => void) => (
    <button className="icon-btn size-7" title={title} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
      {icon}
    </button>
  );

  return (
    <div className={cx("flex h-full min-w-0 flex-col", sending && "pointer-events-none opacity-70")}>
      <input ref={fileInput} type="file" multiple className="hidden" onChange={(e) => onFiles(e.target.files)} />
      {barMode && (
        <div className="fixed right-0 z-[31] flex items-center gap-1" style={{ top: "var(--safe-t, 0px)", height: "calc(var(--appbar-h, 48px) - var(--safe-t, 0px))", paddingRight: "calc(var(--safe-r, 0px) + 8px)" }}>
          <button className="icon-btn" title="Attach files" onClick={attach}><Paperclip size={18} /></button>
          <button className="icon-btn" title="Discard" onClick={discard}><Trash2 size={18} /></button>
          <button className="btn btn-primary px-4!" onClick={doSend} disabled={sending}>
            {sending ? <Loader2 size={15} className="spin" /> : <Send size={15} />} Send
          </button>
        </div>
      )}
      <div className={cx("flex shrink-0 items-center justify-between border-b border-line px-5 py-2 max-md:px-3", barMode && "hidden")}>
        <div className="flex items-center gap-2 text-[15px] font-semibold">
          <span className="max-md:hidden">New message</span>
          <span className="text-[12px] font-normal text-muted">{status}</span>
        </div>
        <div className="flex items-center gap-2">
          <button className="icon-btn" title="Discard" onClick={discard}><Trash2 size={15} /></button>
          <button className="btn btn-primary" onClick={doSend} disabled={sending}>
            {sending ? <Loader2 size={13} className="spin" /> : <Send size={13} />} Send
            <span className="ml-1 text-[11px] opacity-70 max-md:hidden">Ctrl+Enter</span>
          </button>
        </div>
      </div>

      <div className="shrink-0 space-y-0 px-5 pt-2 max-md:px-3">
        {accounts.length > 1 && (
          <div className="flex items-center border-b border-line py-1">
            <span className="w-14 text-muted">From</span>
            <select className="h-7 flex-1 bg-transparent outline-none" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name ? `${a.name} <${a.email}>` : a.email}</option>
              ))}
            </select>
          </div>
        )}
        <div className="flex items-start border-b border-line py-0.5">
          <span className="w-14 pt-1.5 text-muted">To</span>
          <RecipientInput value={to} onChange={setTo} autoFocus={!init.to?.length} />
          <div className="flex gap-2 pt-1.5 text-[12px] text-muted">
            {!showCc && <button className="hover:text-fg" onClick={() => setShowCc(true)}>Cc</button>}
            {!showBcc && <button className="hover:text-fg" onClick={() => setShowBcc(true)}>Bcc</button>}
          </div>
        </div>
        {showCc && (
          <div className="flex items-start border-b border-line py-0.5">
            <span className="w-14 pt-1.5 text-muted">Cc</span>
            <RecipientInput value={cc} onChange={setCc} />
          </div>
        )}
        {showBcc && (
          <div className="flex items-start border-b border-line py-0.5">
            <span className="w-14 pt-1.5 text-muted">Bcc</span>
            <RecipientInput value={bcc} onChange={setBcc} />
          </div>
        )}
        <div className="flex items-center border-b border-line py-0.5">
          <span className="w-14 text-muted">Subject</span>
          <input className="h-8 flex-1 bg-transparent outline-none" value={subject} onChange={(e) => setSubject(e.target.value)} />
        </div>
      </div>

      <div className="chips-scroll relative flex shrink-0 items-center gap-0.5 overflow-x-auto px-4 py-1.5 max-md:px-2">
        {tb(<Bold size={14} />, "Bold (Ctrl+B)", () => exec("bold"))}
        {tb(<Italic size={14} />, "Italic (Ctrl+I)", () => exec("italic"))}
        {tb(<Underline size={14} />, "Underline (Ctrl+U)", () => exec("underline"))}
        {!phone && tb(<Strikethrough size={14} />, "Strikethrough", () => exec("strikeThrough"))}
        <span className="mx-1 h-4 w-px bg-line" />
        {tb(<List size={14} />, "Bulleted list", () => exec("insertUnorderedList"))}
        {tb(<ListOrdered size={14} />, "Numbered list", () => exec("insertOrderedList"))}
        {tb(<Quote size={14} />, "Quote", () => exec("formatBlock", "blockquote"))}
        {tb(<Link2 size={14} />, "Insert link", openLink)}
        {!phone && tb(<RemoveFormatting size={14} />, "Clear formatting", () => exec("removeFormat"))}
        {!barMode && <span className="mx-1 h-4 w-px bg-line" />}
        {!barMode && tb(<Paperclip size={14} />, "Attach files", attach)}
        {aiOn && (
          <MenuButton
            trigger={(p) => (
              <button ref={p.ref} className="btn h-7" onClick={p.onClick} disabled={aiBusy}>
                {aiBusy ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />} AI
              </button>
            )}
          >
            {(close) => (
              <>
                {[["Improve writing", "Improve the writing: clearer and more natural, same meaning."], ["Make shorter", "Make it shorter and more direct."], ["Make friendlier", "Make the tone warmer and friendlier."], ["Make formal", "Make the tone more formal and professional."], ["Fix grammar", "Fix spelling and grammar only."]].map(([l, i]) => (
                  <MenuItem key={l} onClick={() => { close(); rewrite(i); }}>{l}</MenuItem>
                ))}
              </>
            )}
          </MenuButton>
        )}
        {barMode && status && <span className="ml-auto shrink-0 whitespace-nowrap pl-2 pr-1 text-[12px] text-muted">{status}</span>}
        {linkOpen && (
          <div className="menu pop absolute left-40 top-9 z-20 flex items-center gap-1 p-1.5 max-md:left-2 max-md:right-2">
            <input ref={linkInput} className="field h-7 w-64 max-md:w-auto max-md:min-w-0 max-md:flex-1" placeholder="https://" onKeyDown={(e) => { if (e.key === "Enter") applyLink((e.target as HTMLInputElement).value); if (e.key === "Escape") setLinkOpen(false); }} />
            <button className="btn h-7" onClick={() => applyLink(linkInput.current?.value ?? "")}>Add</button>
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 max-md:px-4">
        <div
          ref={editor}
          contentEditable
          suppressContentEditableWarning
          data-placeholder="Write your message…"
          className="compose-body selectable min-h-[260px] text-[14px] leading-relaxed outline-none"
          onInput={touch}
          onPaste={(e) => {
            const html = e.clipboardData.getData("text/html");
            if (!html) return;
            e.preventDefault();
            const clean = DOMPurify.sanitize(html, { ALLOWED_TAGS: ["b", "i", "u", "em", "strong", "a", "p", "br", "ul", "ol", "li", "blockquote", "div", "span", "h1", "h2", "h3", "code", "pre", "table", "tr", "td", "th", "tbody", "thead"], ALLOWED_ATTR: ["href"] });
            document.execCommand("insertHTML", false, clean);
          }}
        />
        {atts.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
            {atts.map((a, i) => (
              <span key={(a.path ?? a.filename) + i} className="flex h-8 items-center gap-1.5 rounded-lg border border-line bg-sunken pl-2 pr-1">
                <Paperclip size={13} className="text-muted" />
                <span className="max-w-[240px] truncate">{a.filename}</span>
                <button className="icon-btn size-6" onClick={() => setAtts((x) => x.filter((_, j) => j !== i))}><X size={12} /></button>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

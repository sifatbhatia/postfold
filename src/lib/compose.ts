import { format } from "date-fns";
import { api, type Account, type Addr, type Message } from "./api";
import type { ComposeInit } from "./store";
import { displayName, escapeHtml, textToHtml } from "./util";

const wrap = (id: string) => (id.startsWith("<") ? id : `<${id}>`);
const stripPrefix = (s: string) => s.replace(/^\s*((re|fwd?|aw|sv)\s*:\s*)+/i, "").trim();

function dedupe(list: Addr[], exclude: string[]): Addr[] {
  const seen = new Set(exclude.map((e) => e.toLowerCase()));
  return list.filter((a) => {
    const k = a.address.toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export const sigHtml = (acct?: Account) => (acct?.signature?.trim() ? `<div><br></div><div data-sig="1">-- <br>${acct.signature.includes("<") ? acct.signature : textToHtml(acct.signature)}</div>` : "");

function quoteBlock(m: Message): string {
  const when = format(new Date(m.date * 1000), "EEE, MMM d, yyyy 'at' HH:mm");
  const who = `${escapeHtml(displayName(m.from))} &lt;${escapeHtml(m.from.address)}&gt;`;
  const body = m.bodyHtml ? m.bodyHtml.replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "").replace(/<\/?(html|body)[^>]*>/gi, "") : textToHtml(m.bodyText);
  return `<div>On ${when}, ${who} wrote:</div><blockquote>${body}</blockquote>`;
}

export async function buildReply(m: Message, mode: "reply" | "all" | "forward", accounts: Account[]): Promise<ComposeInit> {
  const acct = accounts.find((a) => a.id === m.accountId);
  const mine = accounts.map((a) => a.email);
  const base: ComposeInit = {
    accountId: m.accountId,
    threadId: m.threadId,
    inReplyTo: wrap(m.messageId),
    references: [...m.references.split(/\s+/).filter(Boolean).map(wrap), wrap(m.messageId)].join(" "),
  };
  if (mode === "forward") {
    const fwd = `<div>---------- Forwarded message ---------<br>From: ${escapeHtml(displayName(m.from))} &lt;${escapeHtml(m.from.address)}&gt;<br>Date: ${format(new Date(m.date * 1000), "EEE, MMM d, yyyy 'at' HH:mm")}<br>Subject: ${escapeHtml(m.subject)}<br>To: ${escapeHtml(m.to.map((a) => a.address).join(", "))}</div><br>${m.bodyHtml || textToHtml(m.bodyText)}`;
    const attachments = [];
    for (const a of m.attachments.filter((a) => !a.inline)) {
      try {
        const path = await api.saveAttachment(m.id, a.idx);
        attachments.push({ filename: a.filename, mime: a.mime, path });
      } catch {
        /* skip attachments that can't be fetched */
      }
    }
    return { ...base, inReplyTo: undefined, references: undefined, subject: `Fwd: ${stripPrefix(m.subject)}`, bodyHtml: `<div><br></div>${sigHtml(acct)}<br>${fwd}`, attachments };
  }
  const primary: Addr = m.replyTo ? { name: m.from.name, address: m.replyTo } : m.from;
  const sentByMe = mine.some((e) => e.toLowerCase() === m.from.address.toLowerCase());
  let to = sentByMe ? m.to : [primary];
  let cc: Addr[] = [];
  if (mode === "all") {
    to = dedupe([...(sentByMe ? m.to : [primary]), ...(sentByMe ? [] : m.to)], mine);
    cc = dedupe(m.cc, [...mine, ...to.map((a) => a.address)]);
  } else {
    to = dedupe(to, sentByMe ? [] : mine);
  }
  return { ...base, to, cc, subject: `Re: ${stripPrefix(m.subject)}`, bodyHtml: `<div><br></div>${sigHtml(acct)}<br>${quoteBlock(m)}` };
}

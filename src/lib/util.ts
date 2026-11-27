import { format, isThisYear, isToday, isYesterday, differenceInCalendarDays, startOfDay } from "date-fns";
import type { Addr } from "./api";

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");

const ms = (ts: number) => new Date(ts * 1000);

export function listTime(ts: number): string {
  const d = ms(ts);
  if (isToday(d) || isYesterday(d)) return format(d, "HH:mm");
  const diff = differenceInCalendarDays(new Date(), d);
  if (diff < 7 && diff > 0) return format(d, "EEE");
  return isThisYear(d) ? format(d, "MMM d") : format(d, "MMM d, yyyy");
}

export function groupLabel(ts: number): string {
  const d = ms(ts);
  if (isToday(d)) return "Today";
  if (isYesterday(d)) return "Yesterday";
  const diff = differenceInCalendarDays(new Date(), d);
  if (diff > 0 && diff < 7) return "This week";
  if (diff < 0) return "Upcoming";
  return isThisYear(d) ? format(d, "MMMM") : format(d, "MMMM yyyy");
}

export const fullTime = (ts: number) => format(ms(ts), "EEE, MMM d, yyyy 'at' HH:mm");
export const shortDay = (ts: number) => format(ms(ts), "EEE, MMM d");

export function relDay(ts: number): string {
  const d = ms(ts);
  if (isToday(d)) return "Today";
  if (isYesterday(d)) return "Yesterday";
  const diff = differenceInCalendarDays(d, new Date());
  if (diff === 1) return "Tomorrow";
  return format(d, isThisYear(d) ? "EEE, MMM d" : "MMM d, yyyy");
}

export const nowSec = () => Math.floor(Date.now() / 1000);
export const dayStart = (ts: number) => Math.floor(startOfDay(ms(ts)).getTime() / 1000);

/** Task due dates and all-day events are calendar dates stored as UTC timestamps; map one to local midnight of that same date. */
export const utcDateToLocal = (ts: number) => {
  const d = new Date(ts * 1000);
  return Math.floor(new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime() / 1000);
};

export function initials(name: string, email = ""): string {
  const src = (name || email.split("@")[0] || "?").replace(/[<>"()]/g, "").trim();
  const parts = src.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

const PALETTE = ["#6366f1", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#ec4899", "#8b5cf6", "#14b8a6", "#f97316", "#64748b"];
export function colorFor(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

export const displayName = (a: Addr) => a.name?.trim() || a.address.split("@")[0] || a.address;
export const fmtAddr = (a: Addr) => (a.name ? `${a.name} <${a.address}>` : a.address);

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function textToHtml(s: string): string {
  return escapeHtml(s).replace(/\r?\n/g, "<br>");
}

export function htmlToText(html: string): string {
  const d = document.createElement("div");
  d.innerHTML = html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h\d|blockquote)>/gi, "\n");
  return (d.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
}

export function parseAddrs(input: string): Addr[] {
  return input
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const m = s.match(/^(.*?)\s*<([^>]+)>$/);
      return m ? { name: m[1].replace(/^"|"$/g, ""), address: m[2].trim() } : { name: "", address: s };
    });
}

export const isEmail = (s: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s);

export function parseUnsub(h: string): { url?: string; mailto?: string } {
  const out: { url?: string; mailto?: string } = {};
  for (const m of h.matchAll(/<([^>]+)>/g)) {
    if (m[1].startsWith("http")) out.url ??= m[1];
    else if (m[1].startsWith("mailto:")) out.mailto ??= m[1];
  }
  return out;
}

export function parseQuickDate(input: string): { title: string; due: number } {
  const s = input.trim();
  const now = new Date();
  const days = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  const re = /\b(today|tomorrow|tmrw|next week|mon|tue|wed|thu|fri|sat|sun)[a-z]*\b\s*$/i;
  const m = s.match(re);
  if (!m) return { title: s, due: 0 };
  const w = m[1].toLowerCase();
  const d = startOfDay(now);
  if (w === "tomorrow" || w === "tmrw") d.setDate(d.getDate() + 1);
  else if (w === "next week") d.setDate(d.getDate() + 7);
  else if (w !== "today") {
    const target = days.indexOf(w.slice(0, 3));
    let add = (target - d.getDay() + 7) % 7;
    if (add === 0) add = 7;
    d.setDate(d.getDate() + add);
  }
  return { title: s.slice(0, m.index).trim() || s, due: Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 12) / 1000) };
}

/** When a message's subject is the first line of its body, the preview repeats it; strip the overlap. */
export function dedupeSnippet(subject: string, snippet: string): string {
  if (!subject || !snippet) return snippet;
  const minLen = Math.min(snippet.length, subject.length);
  let n = 0;
  while (n < minLen && snippet[n].toLowerCase() === subject[n].toLowerCase()) n++;
  if (n < 12) return snippet;
  return snippet.slice(n).replace(/^[\s\-—–:;.,]+/, "");
}

import { useEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "dompurify";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ImageOff } from "lucide-react";
import { useStore } from "../lib/store";
import { cx } from "../lib/util";

const URL_RE = /(https?:\/\/[^\s<>()"']+)/g;

export function PlainText({ text }: { text: string }) {
  const parts = text.split(URL_RE);
  return (
    <div className="selectable whitespace-pre-wrap break-words leading-relaxed">
      {parts.map((p, i) =>
        i % 2 ? (
          <a key={i} href={p} className="text-accent underline" onClick={(e) => { e.preventDefault(); openUrl(p); }}>
            {p}
          </a>
        ) : (
          p
        ),
      )}
    </div>
  );
}

function useDarkClass() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    const el = document.documentElement;
    const mo = new MutationObserver(() => setDark(el.classList.contains("dark")));
    mo.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);
  return dark;
}

/** Newsletters and other designed mail set their own backgrounds; those keep a white canvas. Everything else follows the app theme. */
const isDesigned = (html: string) => /bgcolor\s*=|background(-color|-image)?\s*:|background\s*=/i.test(html) || (html.match(/<table/gi)?.length ?? 0) >= 3;

const hasRemote = (html: string) => /<img[^>]+src\s*=\s*["']?https?:/i.test(html) || /url\(\s*["']?https?:/i.test(html) || /background\s*=\s*["']?https?:/i.test(html);

export function MessageBody({ html, text, sender }: { html: string; text: string; sender: string }) {
  const settings = useStore((s) => s.settings);
  const setSetting = useStore((s) => s.setSetting);
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(60);
  const allowedList: string[] = useMemo(() => {
    try {
      return JSON.parse(settings["images.allowed"] ?? "[]");
    } catch {
      return [];
    }
  }, [settings]);
  const always = settings["images.always"] === "true";
  const [loadOnce, setLoadOnce] = useState(false);
  const allow = always || loadOnce || allowedList.includes(sender.toLowerCase());
  const remote = useMemo(() => hasRemote(html), [html]);
  const designed = useMemo(() => isDesigned(html), [html]);
  const dark = useDarkClass();

  const doc = useMemo(() => {
    if (!html.trim()) return "";
    const clean = DOMPurify.sanitize(html, {
      ADD_TAGS: ["style"],
      FORBID_TAGS: ["script", "iframe", "object", "embed", "form", "input", "button", "textarea", "select", "meta", "link", "base", "svg", "math"],
      FORBID_ATTR: ["srcset", "ping", "formaction"],
      ALLOW_DATA_ATTR: false,
      FORCE_BODY: true,
    });
    const csp = `default-src 'none'; img-src data: ${allow ? "https: http:" : ""}; style-src 'unsafe-inline'; font-src data: ${allow ? "https:" : ""}`;
    const v = (n: string, d: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d;
    const base = `html,body{margin:0;padding:0;word-wrap:break-word;overflow-wrap:anywhere;height:auto!important;min-height:0!important}
      body{font:14px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
      @media (pointer:coarse){body{font-size:15px}}
      img{max-width:100%;height:auto}pre{white-space:pre-wrap}`;
    const theme = designed
      ? `:root{color-scheme:light}html,body{background:#fff;color:#1b1f26}body{padding:8px}a{color:#2563eb}
         blockquote{margin:8px 0;padding-left:12px;border-left:3px solid #d6dae1;color:#586070}`
      : `:root{color-scheme:${dark ? "dark" : "light"}}html,body{background:transparent;color:${v("--fg", dark ? "#e6e8ec" : "#1b1f26")}}
         a{color:${v("--accent", "#2563eb")}}
         blockquote{margin:8px 0;padding-left:12px;border-left:3px solid ${v("--line-strong", "#d6dae1")};color:${v("--fg-muted", "#6a7280")}}
         ${dark ? `body *:not(a):not(a *){color:inherit!important;background-color:transparent!important}a,a *{color:${v("--accent", "#8ab4f8")}!important}hr{border-color:${v("--line-strong", "#444")}}` : ""}`;
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>${base}${theme}</style></head><body>${clean}</body></html>`;
  }, [html, allow, designed, dark]);

  useEffect(() => {
    const f = ref.current;
    if (!f || !doc) return;
    let outer: ResizeObserver | undefined;
    let inner: ResizeObserver | undefined;
    let raf = 0;
    const stop = () => {
      cancelAnimationFrame(raf);
      outer?.disconnect();
      inner?.disconnect();
    };
    const onLoad = () => {
      const d = f.contentDocument;
      // The initial about:blank document also reports "complete"; only wire up the real srcdoc document, once.
      if (!d || d.URL !== "about:srcdoc") return;
      stop();
      // The html box's own height, not scrollHeight: scrollHeight never drops below the frame's viewport, so it feeds back on itself.
      const measure = () => setHeight(Math.max(40, Math.ceil(d.documentElement.getBoundingClientRect().height)));
      let lastW = -1;
      // Shrink fixed-width layouts (600px newsletters) to the available width instead of clipping them.
      const fit = () => {
        const w = f.clientWidth;
        if (!w || w === lastW) return;
        lastW = w;
        d.body.style.zoom = "1";
        const sw = d.documentElement.scrollWidth;
        d.body.style.zoom = sw > w + 2 ? String(w / sw) : "1";
      };
      const update = () => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          fit();
          measure();
        });
      };
      fit();
      measure();
      // Observe content with the frame's own ResizeObserver: a parent-window observer on nodes inside the
      // iframe document gets re-delivered every frame in Chromium (endless "ResizeObserver loop" errors).
      const FrameRO = ((f.contentWindow as (Window & typeof globalThis) | null)?.ResizeObserver ?? ResizeObserver) as typeof ResizeObserver;
      inner = new FrameRO(update);
      inner.observe(d.documentElement);
      outer = new ResizeObserver(update);
      outer.observe(f);
      d.addEventListener("click", (e) => {
        const a = (e.target as HTMLElement).closest("a");
        if (!a) return;
        e.preventDefault();
        const href = a.getAttribute("href") ?? "";
        if (/^(https?:|mailto:|tel:)/i.test(href)) openUrl(href);
      });
    };
    f.addEventListener("load", onLoad);
    if (f.contentDocument?.readyState === "complete") onLoad();
    return () => {
      f.removeEventListener("load", onLoad);
      stop();
    };
  }, [doc]);

  if (!doc) return <PlainText text={text} />;
  return (
    <div>
      {remote && !allow && (
        <div className="mb-2 flex items-center gap-2 rounded-lg bg-sunken px-3 py-1.5 text-muted">
          <ImageOff size={14} />
          <span className="flex-1">Remote images are blocked to protect your privacy.</span>
          <button className="font-medium text-accent" onClick={() => setLoadOnce(true)}>Load once</button>
          <button
            className="font-medium text-accent"
            onClick={() => setSetting("images.allowed", JSON.stringify([...allowedList, sender.toLowerCase()]))}
          >
            Always from sender
          </button>
        </div>
      )}
      <iframe
        ref={ref}
        title="message"
        sandbox="allow-same-origin"
        srcDoc={doc}
        className={cx("block w-full border-0", designed ? "rounded-xl bg-white" : "bg-transparent")}
        style={{ height }}
      />
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "dompurify";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ImageOff } from "lucide-react";
import { useStore } from "../lib/store";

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
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>
      html,body{margin:0;padding:0;background:#fff;color:#1b1f26;font:14px/1.5 "Segoe UI",system-ui,sans-serif;word-wrap:break-word;overflow-wrap:anywhere}
      body{padding:6px 12px}img{max-width:100%;height:auto}table{max-width:100%}a{color:#2563eb}pre{white-space:pre-wrap}
      blockquote{margin:8px 0;padding-left:12px;border-left:3px solid #d6dae1;color:#586070}
    </style></head><body>${clean}</body></html>`;
  }, [html, allow]);

  useEffect(() => {
    const f = ref.current;
    if (!f || !doc) return;
    let ro: ResizeObserver | undefined;
    const onLoad = () => {
      const d = f.contentDocument;
      if (!d) return;
      const measure = () => setHeight(Math.max(40, d.documentElement.scrollHeight));
      measure();
      ro = new ResizeObserver(measure);
      ro.observe(d.body);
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
      ro?.disconnect();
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
        className="block w-full rounded-lg border-0 bg-white"
        style={{ height }}
      />
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { api, type Addr, type Contact } from "../lib/api";
import { cx, displayName, isEmail, parseAddrs } from "../lib/util";
import { Avatar } from "./ui";

export function RecipientInput({ value, onChange, autoFocus, placeholder }: { value: Addr[]; onChange: (v: Addr[]) => void; autoFocus?: boolean; placeholder?: string }) {
  const [text, setText] = useState("");
  const [sugg, setSugg] = useState<Contact[]>([]);
  const [hl, setHl] = useState(0);
  const [focus, setFocus] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const q = text.trim();
    if (!q) return setSugg([]);
    const t = setTimeout(() => api.searchContacts(q).then((r) => { setSugg(r.filter((c) => !value.some((v) => v.address.toLowerCase() === c.email.toLowerCase()))); setHl(0); }).catch(() => {}), 100);
    return () => clearTimeout(t);
  }, [text, value]);

  const add = (list: Addr[]) => {
    const fresh = list.filter((a) => a.address && !value.some((v) => v.address.toLowerCase() === a.address.toLowerCase()));
    if (fresh.length) onChange([...value, ...fresh]);
    setText("");
    setSugg([]);
  };

  const commit = () => {
    if (!text.trim()) return false;
    add(parseAddrs(text));
    return true;
  };

  return (
    <div className="relative flex-1">
      <div className="flex min-h-[30px] flex-wrap items-center gap-1 py-0.5" onClick={() => input.current?.focus()}>
        {value.map((a, i) => (
          <span key={a.address + i} className={cx("flex h-6 items-center gap-1 rounded-full border pl-1 pr-1.5", isEmail(a.address) ? "border-line bg-sunken" : "border-danger/50 bg-danger/10 text-danger")} title={a.address}>
            <Avatar name={a.name} email={a.address} size={16} />
            <span className="max-w-[200px] truncate">{displayName(a)}</span>
            <button onClick={(e) => { e.stopPropagation(); onChange(value.filter((_, j) => j !== i)); }} className="text-subtle hover:text-fg">
              <X size={11} />
            </button>
          </span>
        ))}
        <input
          ref={input}
          autoFocus={autoFocus}
          value={text}
          placeholder={value.length ? "" : placeholder}
          className="h-6 min-w-[120px] flex-1 bg-transparent outline-none"
          onFocus={() => setFocus(true)}
          onBlur={() => { setFocus(false); commit(); }}
          onChange={(e) => {
            const v = e.target.value;
            if (/[,;]\s*$/.test(v)) add(parseAddrs(v));
            else setText(v);
          }}
          onPaste={(e) => {
            const t = e.clipboardData.getData("text");
            if (/[,;\n]/.test(t)) {
              e.preventDefault();
              add(parseAddrs(t.replace(/\n/g, ",")));
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && sugg.length) { e.preventDefault(); setHl((h) => (h + 1) % sugg.length); }
            else if (e.key === "ArrowUp" && sugg.length) { e.preventDefault(); setHl((h) => (h - 1 + sugg.length) % sugg.length); }
            else if ((e.key === "Enter" || e.key === "Tab") && sugg.length && text.trim()) {
              e.preventDefault();
              const c = sugg[hl];
              add([{ name: c.name, address: c.email }]);
            } else if ((e.key === "Enter" || e.key === "Tab") && text.trim()) {
              if (commit()) e.preventDefault();
            } else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
          }}
        />
      </div>
      {focus && sugg.length > 0 && (
        <div className="menu pop absolute left-0 top-full z-30 mt-1 w-[360px]">
          {sugg.map((c, i) => (
            <button key={c.email} className={cx("menu-item h-9", i === hl && "hl")} onMouseDown={(e) => { e.preventDefault(); add([{ name: c.name, address: c.email }]); }}>
              <Avatar name={c.name} email={c.email} size={22} />
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium">{c.name || c.email.split("@")[0]}</span> <span className="text-muted">{c.email}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

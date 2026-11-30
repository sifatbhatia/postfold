import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Bell, CalendarDays, Check, Command, Loader2, Mail, Monitor, Moon, ShieldCheck, Sparkles, Sun } from "lucide-react";
import { api, type ThreadRow } from "../lib/api";
import { useStore } from "../lib/store";
import { isMobile } from "../lib/platform";
import { cx, listTime } from "../lib/util";
import { AccountSetup } from "./AccountSetup";
import { Toggle } from "./ui";
import wordmarkDark from "../assets/postfold-wordmark-black.png";
import wordmarkLight from "../assets/postfold-wordmark-white.png";

type Step = "welcome" | "connect" | "syncing" | "personalize";
const STEPS: Step[] = ["welcome", "connect", "syncing", "personalize"];

interface Provider {
  id: string;
  name: string;
  sub: string;
  color: string;
  letter?: string;
  oauth?: "google" | "microsoft";
  hint?: string;
  placeholder?: string;
}

const PROVIDERS: Provider[] = [
  { id: "google", name: "Google", sub: "Gmail & Google Workspace", color: "#ea4335", letter: "G", oauth: "google" },
  { id: "microsoft", name: "Microsoft", sub: "Outlook, Hotmail, Microsoft 365", color: "#0078d4", letter: "M", oauth: "microsoft" },
  { id: "icloud", name: "iCloud", sub: "Apple Mail", color: "#3b82f6", letter: "i", placeholder: "you@icloud.com", hint: "iCloud needs an app-specific password. Create one at appleid.apple.com under Sign-In and Security." },
  { id: "yahoo", name: "Yahoo", sub: "Yahoo & AOL", color: "#6001d2", letter: "Y", placeholder: "you@yahoo.com", hint: "Yahoo needs an app password. Create one in Account Security." },
  { id: "fastmail", name: "Fastmail", sub: "Fastmail", color: "#0067b9", letter: "F", placeholder: "you@fastmail.com", hint: "Create an app password in Fastmail under Settings, Privacy & Security." },
  { id: "other", name: "Anything else", sub: "Server detected for you", color: "#64748b", hint: "Enter your address and we'll find your provider's IMAP and SMTP settings. Self-hosted servers can be adjusted manually." },
];

function Badge({ p, size = 36 }: { p: Provider; size?: number }) {
  return (
    <span className="grid shrink-0 place-items-center rounded-xl text-white" style={{ width: size, height: size, background: p.color, fontSize: size * 0.45, fontWeight: 700 }}>
      {p.letter ?? <Mail size={size * 0.5} />}
    </span>
  );
}

function Dots({ step }: { step: Step }) {
  const i = STEPS.indexOf(step);
  return (
    <div className="flex items-center justify-center gap-1.5">
      {STEPS.map((s, j) => (
        <span key={s} className={cx("h-1.5 rounded-full transition-all", j === i ? "w-5 bg-accent" : j < i ? "w-1.5 bg-accent/60" : "w-1.5 bg-strong")} />
      ))}
    </div>
  );
}

function Welcome({ next, skip }: { next: () => void; skip: () => void }) {
  const features = [
    { icon: <Sparkles size={16} />, title: "A calm, triaged inbox", text: "See what needs you first. Everything else waits." },
    { icon: <CalendarDays size={16} />, title: "Mail, calendar and tasks together", text: "Turn an email into a task or a meeting without switching apps." },
    { icon: <ShieldCheck size={16} />, title: "Private by design", text: "Your mail is cached on this device. No middleman servers." },
  ];
  return (
    <div className="pop text-center">
      <img src={wordmarkDark} alt="PostFold" className="mx-auto h-12 select-none dark:hidden" draggable={false} />
      <img src={wordmarkLight} alt="PostFold" className="mx-auto hidden h-12 select-none dark:block" draggable={false} />
      <h1 className="mt-8 text-[26px] font-semibold leading-tight tracking-tight">Email that gets out of your way.</h1>
      <p className="mx-auto mt-2 max-w-[400px] text-[14px] text-muted">Works with Gmail, Outlook, iCloud, Fastmail, Yahoo and any IMAP provider.</p>
      <div className="mx-auto mt-8 max-w-[420px] space-y-3 text-left">
        {features.map((f) => (
          <div key={f.title} className="flex items-start gap-3">
            <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent">{f.icon}</span>
            <div>
              <div className="font-medium">{f.title}</div>
              <div className="text-[12.5px] text-muted">{f.text}</div>
            </div>
          </div>
        ))}
      </div>
      <button autoFocus className="btn btn-primary mt-9 h-10 px-6 text-[14px]" onClick={next}>
        Get started <ArrowRight size={15} />
      </button>
      <div>
        <button className="mt-3 text-[12px] text-muted hover:text-fg" onClick={skip}>I'll set up later</button>
      </div>
    </div>
  );
}

function Connect({ onConnected, back, skip }: { onConnected: () => void; back: () => void; skip: () => void }) {
  const { settings, setSetting, refreshAccounts, handleError } = useStore();
  const [picked, setPicked] = useState<Provider | null>(null);
  const [waiting, setWaiting] = useState<Provider | null>(null);
  const [msId, setMsId] = useState("");
  const [needMs, setNeedMs] = useState(false);
  const hasClient = (p: string) => !!settings[`oauth.${p}.client_id`]?.trim();

  const startOAuth = async (p: Provider) => {
    if (p.oauth === "microsoft" && !hasClient("microsoft")) return setNeedMs(true);
    if (p.oauth === "google" && !hasClient("google")) return handleError("Google sign-in isn't configured in this build. Add a client ID in Settings, Integrations.");
    setWaiting(p);
    try {
      await api.oauthAddAccount(p.oauth!);
      await refreshAccounts();
      onConnected();
    } catch (e) {
      handleError(e);
      setWaiting(null);
    }
  };

  if (waiting) {
    return (
      <div className="pop text-center">
        <Badge p={waiting} size={52} />
        <h2 className="mt-5 text-[20px] font-semibold">Finish signing in with {waiting.name}</h2>
        <p className="mx-auto mt-2 max-w-[360px] text-muted">A browser window opened. Choose your account and approve access, then come back here.</p>
        <Loader2 size={20} className="spin mx-auto mt-6 text-muted" />
        <button className="mt-6 text-[12px] text-muted hover:text-fg" onClick={() => setWaiting(null)}>Cancel</button>
      </div>
    );
  }

  if (needMs) {
    return (
      <div className="pop mx-auto max-w-[420px]">
        <h2 className="text-[20px] font-semibold">Microsoft sign-in needs an app ID</h2>
        <p className="mt-1 text-[13px] text-muted">Register a free app in Azure (Mobile and desktop, redirect http://localhost) and paste its Application (client) ID. Details are in Settings, Integrations.</p>
        <input autoFocus className="field mt-4 h-9" placeholder="Application (client) ID" value={msId} onChange={(e) => setMsId(e.target.value)} />
        <div className="mt-4 flex justify-between">
          <button className="btn" onClick={() => setNeedMs(false)}><ArrowLeft size={13} /> Back</button>
          <button
            className="btn btn-primary"
            disabled={msId.trim().length < 8}
            onClick={async () => {
              await setSetting("oauth.microsoft.client_id", msId.trim());
              setNeedMs(false);
              startOAuth(PROVIDERS[1]);
            }}
          >
            Continue
          </button>
        </div>
      </div>
    );
  }

  if (picked) {
    return (
      <div className="pop mx-auto max-w-[420px]">
        <div className="mb-5 flex items-center gap-3">
          <Badge p={picked} />
          <div>
            <h2 className="text-[18px] font-semibold leading-tight">Connect {picked.id === "other" ? "your email" : picked.name}</h2>
            <div className="text-[12px] text-muted">{picked.sub}</div>
          </div>
        </div>
        <AccountSetup compact hideTitle hint={picked.hint} placeholder={picked.placeholder} onDone={onConnected} />
        <button className="btn mt-5" onClick={() => setPicked(null)}><ArrowLeft size={13} /> Choose another provider</button>
      </div>
    );
  }

  return (
    <div className="pop">
      <h2 className="text-center text-[22px] font-semibold tracking-tight">Connect your first account</h2>
      <p className="mx-auto mt-1.5 max-w-[380px] text-center text-muted">You can add more accounts later. Your password never leaves this device.</p>
      <div className="mx-auto mt-7 grid max-w-[520px] grid-cols-1 gap-3 sm:grid-cols-2">
        {PROVIDERS.map((p) => (
          <button
            key={p.id}
            onClick={() => (p.oauth ? startOAuth(p) : setPicked(p))}
            className="flex items-center gap-3 rounded-xl border border-line bg-panel p-3 text-left transition-all active:scale-[0.98] hover:-translate-y-px hover:border-strong hover:shadow-[0_6px_18px_-8px_rgba(15,23,42,0.25)] max-md:min-h-[64px] max-md:p-3.5"
          >
            <Badge p={p} />
            <span className="min-w-0">
              <span className="block font-semibold">{p.name}</span>
              <span className="block truncate text-[12px] text-muted">{p.sub}</span>
            </span>
          </button>
        ))}
      </div>
      <div className="mt-7 flex justify-center gap-5 text-[12px]">
        <button className="text-muted hover:text-fg" onClick={back}>Back</button>
        <button className="text-muted hover:text-fg" onClick={skip}>Skip for now</button>
      </div>
    </div>
  );
}

function Syncing({ next }: { next: () => void }) {
  const { accounts, version } = useStore();
  const acct = accounts[accounts.length - 1];
  const [rows, setRows] = useState<ThreadRow[]>([]);
  const [count, setCount] = useState(0);
  const [stable, setStable] = useState(0);
  const [waited, setWaited] = useState(0);

  useEffect(() => {
    let last = -1;
    let same = 0;
    const tick = async () => {
      try {
        const r = await api.listThreads({ role: "inbox", limit: 300 });
        setRows(r.slice(0, 4));
        setCount(r.length);
        same = r.length > 0 && r.length === last ? same + 1 : 0;
        last = r.length;
        setStable(same);
      } catch {
        /* keep polling */
      }
      setWaited((w) => w + 1);
    };
    tick();
    const t = setInterval(tick, 1200);
    return () => clearInterval(t);
  }, [version]);

  const done = count > 0 && stable >= 2;
  const items = [
    { label: "Connected securely", ok: true },
    { label: "Reading your folders", ok: count > 0 || waited > 4 },
    { label: count > 0 ? `Importing recent mail (${count} conversations)` : "Importing recent mail", ok: done },
    ...(acct?.auth === "oauth" ? [{ label: "Syncing calendar and tasks", ok: waited > 6 }] : []),
  ];

  return (
    <div className="pop mx-auto max-w-[460px]">
      <h2 className="text-center text-[22px] font-semibold tracking-tight">{done ? "You're all set up" : "Setting things up…"}</h2>
      <p className="mt-1.5 text-center text-muted">{acct?.email}</p>
      <div className="mt-6 space-y-2.5">
        {items.map((it) => (
          <div key={it.label} className="flex items-center gap-3">
            <span className={cx("grid size-5 place-items-center rounded-full", it.ok ? "bg-ok text-white" : "border border-strong")}>
              {it.ok ? <Check size={12} strokeWidth={3} /> : <Loader2 size={11} className="spin text-muted" />}
            </span>
            <span className={it.ok ? "" : "text-muted"}>{it.label}</span>
          </div>
        ))}
      </div>
      {rows.length > 0 && (
        <div className="mt-6 overflow-hidden rounded-xl border border-line">
          {rows.map((r) => (
            <div key={r.id} className="pop flex items-center gap-3 border-b border-line px-3 py-2 last:border-0">
              <span className="w-28 shrink-0 truncate font-medium">{r.fromName || r.fromAddr}</span>
              <span className="min-w-0 flex-1 truncate text-muted">{r.subject}</span>
              <span className="shrink-0 text-[12px] text-subtle">{listTime(r.date)}</span>
            </div>
          ))}
        </div>
      )}
      <div className="mt-7 text-center">
        <button className="btn btn-primary h-10 px-6 text-[14px]" disabled={count === 0 && waited < 15} onClick={next}>
          {done || count > 0 ? "Continue" : "Continue anyway"} <ArrowRight size={15} />
        </button>
        {count === 0 && waited >= 15 && <p className="mt-3 text-[12px] text-muted">Large mailboxes can take a minute. Mail keeps loading in the background.</p>}
      </div>
    </div>
  );
}

function Personalize({ finish }: { finish: () => void }) {
  const { settings, setSetting } = useStore();
  const theme = settings["theme"] ?? "system";
  const material = settings["material"] ?? "mica";
  const notif = settings["notifications"] !== "false";
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const themes = [
    { id: "system", label: "System", icon: <Monitor size={15} />, bg: "linear-gradient(135deg,#f3f5f9 50%,#1b1e24 50%)" },
    { id: "light", label: "Light", icon: <Sun size={15} />, bg: "#f3f5f9" },
    { id: "dark", label: "Dark", icon: <Moon size={15} />, bg: "#1b1e24" },
  ];
  return (
    <div className="pop mx-auto max-w-[460px]">
      <h2 className="text-center text-[22px] font-semibold tracking-tight">Make it yours</h2>
      <p className="mt-1.5 text-center text-muted">You can change all of this later in Settings.</p>
      <div className="mt-6 grid grid-cols-3 gap-2.5">
        {themes.map((t) => (
          <button key={t.id} onClick={() => setSetting("theme", t.id)} className={cx("rounded-xl border p-2 text-left transition-colors", theme === t.id ? "border-accent ring-2 ring-accent/25" : "border-line hover:border-strong")}>
            <div className="h-12 rounded-lg border border-black/10" style={{ background: t.bg }} />
            <div className="mt-2 flex items-center gap-1.5 px-0.5 text-[12.5px] font-medium">{t.icon}{t.label}</div>
          </button>
        ))}
      </div>
      <div className="mt-5 divide-y divide-line rounded-xl border border-line">
        {!isMobile && (
          <div className="flex items-center justify-between gap-4 p-3">
            <div>
              <div className="font-medium">Soft sidebar</div>
              <div className="text-[12px] text-muted">A subtle Windows 11 Mica tint behind the sidebar.</div>
            </div>
            <Toggle checked={material !== "none"} onChange={(b) => setSetting("material", b ? "mica" : "none")} />
          </div>
        )}
        <div className="flex items-center justify-between gap-4 p-3">
          <div className="flex items-center gap-2">
            <Bell size={15} className="shrink-0 text-muted" />
            <div>
              <div className="font-medium">New mail notifications</div>
              <div className="text-[12px] text-muted">{isMobile ? "Alerts for new unread mail." : "Desktop alerts for new unread mail."}</div>
            </div>
          </div>
          <Toggle checked={notif} onChange={(b) => setSetting("notifications", String(b))} />
        </div>
      </div>
      {!coarse && (
        <div className="mt-4 flex items-center gap-2 rounded-xl bg-sunken p-3 text-[12.5px] text-muted">
          <Command size={14} className="shrink-0" />
          <span>Tip: press <span className="kbd">Ctrl</span> <span className="kbd">K</span> anywhere to jump to mail, run commands, or search.</span>
        </div>
      )}
      <div className="mt-7 text-center">
        <button className="btn btn-primary h-10 px-6 text-[14px]" onClick={finish}>Open my inbox <ArrowRight size={15} /></button>
      </div>
    </div>
  );
}

export function Onboarding({ onFinish }: { onFinish: () => void }) {
  const [step, setStep] = useState<Step>("welcome");
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-[600px] flex-col justify-center px-5 py-8 max-md:justify-start max-md:pt-10 md:px-6 md:py-10">
          {step === "welcome" && <Welcome next={() => setStep("connect")} skip={onFinish} />}
          {step === "connect" && <Connect onConnected={() => setStep("syncing")} back={() => setStep("welcome")} skip={onFinish} />}
          {step === "syncing" && <Syncing next={() => setStep("personalize")} />}
          {step === "personalize" && <Personalize finish={onFinish} />}
        </div>
      </div>
      <div className="shrink-0 pb-5" style={{ paddingBottom: "calc(var(--safe-b, 0px) + 20px)" }}>
        <Dots step={step} />
      </div>
    </div>
  );
}

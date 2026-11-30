import { useState } from "react";
import { ArrowRight, ChevronDown, Loader2, Lock } from "lucide-react";
import { api, type Account } from "../lib/api";
import { useStore } from "../lib/store";
import { cx } from "../lib/util";
import wordmarkDark from "../assets/postfold-wordmark-black.png";
import wordmarkLight from "../assets/postfold-wordmark-white.png";

const PROVIDER_NAME: Record<string, string> = { google: "Google", microsoft: "Microsoft" };

const KNOWN_PROVIDERS = ["gmail.com", "google.com", "googlemail.com", "outlook.com", "office365.com", "microsoft.com", "hotmail.com", "live.com", "yahoo.com", "me.com", "icloud.com", "apple.com", "fastmail.com", "messagingengine.com", "zoho.com", "zoho.eu", "gmx.com", "gmx.net", "gmx.de", "web.de", "yandex.com", "yandex.ru", "secureserver.net", "aol.com", "mail.com", "proton.me", "protonmail.ch", "infomaniak.com", "infomaniak.ch", "mailbox.org", "posteo.de", "posteo.net", "ionos.com", "ionos.de", "strato.de", "ovh.net", "ovh.com", "runbox.com", "hey.com", "disroot.org"];

const domainOf = (email: string) => email.split("@").pop()?.toLowerCase() ?? "";
const baseOf = (host: string) => {
  const l = host.toLowerCase().replace(/\.$/, "").split(".");
  const take = l.length > 2 && l[l.length - 1].length === 2 && ["co", "com", "org", "net", "ac", "gov", "edu"].includes(l[l.length - 2]) ? 3 : 2;
  return l.slice(-take).join(".");
};
/** A server is trusted if it is loopback/private, on the email's own domain, or on a well-known provider. */
function isTrustedHost(email: string, host: string) {
  const h = host.toLowerCase();
  if (h === "localhost" || /^(127\.|10\.|192\.168\.)/.test(h)) return true;
  const b = baseOf(h);
  return b === baseOf(domainOf(email)) || KNOWN_PROVIDERS.includes(b);
}

export function AccountSetup({ onDone, compact, hint, placeholder, hideTitle }: { onDone?: () => void; compact?: boolean; hint?: string; placeholder?: string; hideTitle?: boolean }) {
  const { refreshAccounts, handleError, toast, go, settings } = useStore();
  const [email, setEmail] = useState("");
  const [acct, setAcct] = useState<Account | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [usePassword, setUsePassword] = useState(false);

  const discover = async () => {
    if (!email.includes("@")) return handleError("Enter a valid email address");
    setBusy(true);
    try {
      const a = await api.autodiscover(email);
      setAcct(a);
      setUsePassword(!a.oauthProvider);
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    await refreshAccounts();
    if (onDone) return onDone();
    toast("Account added. Syncing your mail…", { kind: "ok" });
    go("mail");
  };

  const connectPassword = async () => {
    if (!acct) return;
    setBusy(true);
    try {
      await api.addAccount(acct, password);
      await finish();
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(false);
    }
  };

  const connectOAuth = async () => {
    if (!acct) return;
    setBusy(true);
    try {
      await api.oauthAddAccount(acct.oauthProvider, acct.email);
      await finish();
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(false);
    }
  };

  const [okHosts, setOkHosts] = useState("");
  const hostKey = acct ? `${acct.imapHost}|${acct.smtpHost}` : "";
  const untrusted = !!acct && !(isTrustedHost(acct.email, acct.imapHost) && isTrustedHost(acct.email, acct.smtpHost));
  const accepted = okHosts === hostKey;
  const set = (p: Partial<Account>) => setAcct((a) => (a ? { ...a, ...p } : a));
  const hasClient = (p: string) => !!settings[`oauth.${p}.client_id`]?.trim();

  return (
    <div className={cx("mx-auto w-full max-w-[460px]", compact ? "" : "py-10")}>
      {!compact && (
        <div className="mb-8">
          <img src={wordmarkDark} alt="PostFold" className="h-9 select-none dark:hidden" draggable={false} />
          <img src={wordmarkLight} alt="PostFold" className="hidden h-9 select-none dark:block" draggable={false} />
        </div>
      )}
      {!hideTitle && (
        <>
          <h2 className="mb-1 text-[20px] font-semibold">Add an email account</h2>
          <p className="mb-5 text-muted">Works with any IMAP provider: Gmail, Outlook, iCloud, Fastmail, Yahoo, or your own server.</p>
        </>
      )}
      {hint && <p className="mb-4 rounded-lg bg-sunken p-3 text-[12px] text-muted">{hint}</p>}

      <label className="mb-1 block text-[12px] text-muted">Email address</label>
      <div className="flex gap-2">
        <input
          autoFocus
          className="field h-9"
          type="email"
          placeholder={placeholder ?? "you@example.com"}
          value={email}
          onChange={(e) => { setEmail(e.target.value); setAcct(null); }}
          onKeyDown={(e) => e.key === "Enter" && !acct && discover()}
        />
        {!acct && (
          <button className="btn btn-primary h-9" onClick={discover} disabled={busy || !email}>
            {busy ? <Loader2 size={14} className="spin" /> : <ArrowRight size={14} />} Continue
          </button>
        )}
      </div>

      {acct && (
        <div className="pop mt-4 space-y-3">
          <label className="block">
            <span className="mb-1 block text-[12px] text-muted">Your name</span>
            <input className="field h-9" value={acct.name} onChange={(e) => set({ name: e.target.value })} />
          </label>

          {acct.oauthProvider && !usePassword ? (
            <>
              <button className="btn btn-primary h-10 w-full justify-center text-[14px]" onClick={connectOAuth} disabled={busy || !hasClient(acct.oauthProvider)}>
                {busy ? <Loader2 size={14} className="spin" /> : <Lock size={14} />} Sign in with {PROVIDER_NAME[acct.oauthProvider]}
              </button>
              {!hasClient(acct.oauthProvider) && (
                <p className="rounded-lg bg-sunken p-3 text-[12px] text-muted">
                  OAuth needs a {PROVIDER_NAME[acct.oauthProvider]} client ID.{" "}
                  <button className="font-medium text-accent" onClick={() => go("settings", { settingsPage: "integrations" })}>Set it up in Settings → Integrations</button>, or use an app password below.
                </p>
              )}
              <p className="text-[12px] text-muted">OAuth also enables calendar and task sync for this account.</p>
              <button className="text-[12px] text-accent" onClick={() => setUsePassword(true)}>Use an app password instead</button>
            </>
          ) : (
            <>
              <label className="block">
                <span className="mb-1 block text-[12px] text-muted">Password {acct.oauthProvider && "(app password)"}</span>
                <input className="field h-9" type="password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && connectPassword()} />
              </label>
              {acct.oauthProvider === "google" && <p className="text-[12px] text-muted">Gmail requires an app password (Google Account → Security → 2-Step Verification → App passwords).</p>}
              {acct.imapHost.includes("mail.me.com") && <p className="text-[12px] text-muted">iCloud requires an app-specific password from appleid.apple.com.</p>}
              {acct.imapHost.endsWith("infomaniak.com") && <p className="text-[12px] text-muted">Infomaniak: use your account password, or an application password from manager.infomaniak.com if you use two-factor authentication. If login fails, create one under Profile → Application passwords.</p>}
              <button className="flex items-center gap-1 text-[12px] text-muted hover:text-fg" onClick={() => setAdvanced((a) => !a)}>
                <ChevronDown size={12} className={advanced ? "rotate-180" : ""} /> Server settings
              </button>
              {advanced && (
                <div className="space-y-2 rounded-lg border border-line p-3">
                  <div className="text-[12px] font-medium text-muted">Incoming (IMAP)</div>
                  <div className="flex flex-wrap gap-2">
                    <input className="field min-w-0 flex-1 basis-full sm:basis-40" placeholder="imap.example.com" value={acct.imapHost} onChange={(e) => set({ imapHost: e.target.value })} />
                    <input className="field w-20 shrink-0" type="number" value={acct.imapPort} onChange={(e) => set({ imapPort: Number(e.target.value) })} />
                    <select className="field w-28 flex-1 sm:flex-none" value={acct.imapSecurity} onChange={(e) => set({ imapSecurity: e.target.value })}><option value="ssl">SSL/TLS</option><option value="starttls">STARTTLS</option></select>
                  </div>
                  <div className="text-[12px] font-medium text-muted">Outgoing (SMTP)</div>
                  <div className="flex flex-wrap gap-2">
                    <input className="field min-w-0 flex-1 basis-full sm:basis-40" placeholder="smtp.example.com" value={acct.smtpHost} onChange={(e) => set({ smtpHost: e.target.value })} />
                    <input className="field w-20 shrink-0" type="number" value={acct.smtpPort} onChange={(e) => set({ smtpPort: Number(e.target.value) })} />
                    <select className="field w-28 flex-1 sm:flex-none" value={acct.smtpSecurity} onChange={(e) => set({ smtpSecurity: e.target.value })}><option value="ssl">SSL/TLS</option><option value="starttls">STARTTLS</option></select>
                  </div>
                  <div className="text-[12px] font-medium text-muted">Username</div>
                  <input className="field" value={acct.username} onChange={(e) => set({ username: e.target.value })} />
                  <label className="flex items-center gap-2 pt-1 text-[12px] text-muted">
                    <input type="checkbox" checked={!!acct.allowInsecure} onChange={(e) => set({ allowInsecure: e.target.checked })} />
                    Accept self-signed / invalid certificates (self-hosted servers only)
                  </label>
                </div>
              )}
              <div className="rounded-lg bg-sunken p-3 text-[12px] text-muted">
                Your password will be sent to <span className="font-medium text-fg">{acct.imapHost}</span> (incoming) and <span className="font-medium text-fg">{acct.smtpHost}</span> (outgoing).
                {untrusted && !accepted && (
                  <div className="mt-2 rounded-md border border-warn/50 bg-warn/10 p-2 text-fg">
                    These servers don't belong to <b>{domainOf(acct.email)}</b> or a provider we recognise. Only continue if you trust them; a wrong server can steal your password.
                    <label className="mt-1.5 flex items-center gap-2">
                      <input type="checkbox" checked={false} onChange={() => setOkHosts(hostKey)} />
                      I trust these servers
                    </label>
                  </div>
                )}
              </div>
              <button className="btn btn-primary h-9 w-full justify-center" onClick={connectPassword} disabled={busy || !password || (untrusted && !accepted)}>
                {busy && <Loader2 size={14} className="spin" />} Connect
              </button>
              {acct.oauthProvider && <button className="text-[12px] text-accent" onClick={() => setUsePassword(false)}>Use OAuth sign-in instead</button>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

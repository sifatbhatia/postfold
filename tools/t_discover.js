(async () => {
  const emails = ["someone@gmail.com", "x@fastmail.com", "x@mozilla.org", "x@stripe.com", "x@gmx.de", "x@orange.fr", "x@yandex.com", "x@posteo.de", "x@zoho.com", "x@vercel.com"];
  const out = [];
  for (const e of emails) {
    const t0 = Date.now();
    try {
      const a = await window.__TAURI_INTERNALS__.invoke("autodiscover", { email: e });
      out.push(`${e} -> imap ${a.imapHost}:${a.imapPort}/${a.imapSecurity} | smtp ${a.smtpHost}:${a.smtpPort}/${a.smtpSecurity}${a.oauthProvider ? " | oauth=" + a.oauthProvider : ""} (${Date.now() - t0}ms)`);
    } catch (x) {
      out.push(`${e} ERR ${x}`);
    }
  }
  return out.join(" ;; ");
})()

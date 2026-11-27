(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const btn = (t) => [...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith(t));
  const res = { welcome: !!btn("Get started") };
  btn("Get started").click();
  await sleep(500);
  res.providers = [...document.querySelectorAll("button")].map((b) => b.textContent.trim()).filter((t) => /^(Google|Microsoft|iCloud|Yahoo|Fastmail|Anything else)/.test(t)).length;
  return JSON.stringify(res);
})()

import net from "node:net";

const day = (d, h, m) => { const t = new Date(); t.setDate(t.getDate() - d); t.setHours(h, m, 0, 0); return t.toUTCString(); };
const mails = [
  ["Maya Brooks", "maya@acme.co", "September transactions to categorize", "Here are September's 23 card transactions. Can you sort them into the right buckets before the close? Thanks!", day(0, 10, 5)],
  ["Mockframe", "billing@mockframe.io", "Your Mockframe receipt", "$12 a month for the Team plan, billed to the card ending 4417. Receipt attached below.", day(0, 9, 58), "<https://mockframe.io/unsub>"],
  ["Dana Ortiz", "dana@bigco.com", "Re: Thursday demo", "Thursday at 15:30 works. I'm bringing Leo, our CTO, since he signs off on pricing. Can you send over an Okta and 40-seat quote before then?", day(0, 9, 41), null, "<demo1@bigco.com>"],
  ["Accounts Payable", "ap@vendor.com", "Invoice INV-0148", "We need a W-9 on file before we can release the $72,000 payment. Please send it at your earliest convenience.", day(0, 9, 12)],
  ["Marco Ruiz", "marco@northwind.com", "Seats for November", "We're going down to 20 seats in November and would like to talk about an annual price. Could you offer an annual price for 20 seats?", day(0, 8, 30)],
  ["Owen Hart", "owen@clinic.org", "Trial for the clinic", "Twelve of our designers want to try it before we commit. Could you set up a 12-seat trial for us?", day(0, 8, 2)],
  ["Priya Shah", "priya@fund.vc", "Catch up next week?", "Would love 30 minutes next week on the HeroUI Pro launch. Does Tuesday or Wednesday work for a call?", day(1, 16, 20)],
  ["Leo Park", "leo@bigco.com", "Okta setup for the pilot", "Before Thursday, could you share how SAML is set up on your side? Our IT team needs the SSO guide.", day(1, 14, 5)],
  ["Ana Silva", "ana@heroui.dev", "v3.2 launch post", "The draft is in the doc. Would love your eyes on the intro before Monday?", day(1, 11, 30)],
  ["Elena Voss", "elena@lawfirm.com", "Contract redlines", "Legal flagged two clauses in section 4, mostly about how long you keep patient data. Can you reply on the two clauses?", day(1, 10, 12)],
  ["Johah Ng", "jonah@angel.com", "Q3 investor update", "Thanks for the update. Quick question on the churn number in the second paragraph. Can you explain the churn number?", day(1, 9, 3)],
  ["Rosa Kim", "rosa@bank.com", "New account details", "We're moving banks. Can you confirm the new details before the next payment?", day(3, 12, 0)],
  ["Kai Moreno", "kai@podcast.fm", "Podcast intro", "Would you be up for 40 minutes on our show next month? Happy to work around your launch for the podcast interview.", day(3, 9, 0)],
  ["The Weekly Digest", "newsletter@digest.io", "Your weekly digest", "Top stories this week. Unsubscribe anytime.", day(2, 7, 0), "<https://digest.io/unsub?u=1>"],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sock = net.connect(3025, "127.0.0.1");
let buf = "";
sock.on("data", (d) => (buf += d.toString()));
const cmd = async (c) => { sock.write(c + "\r\n"); await sleep(60); const r = buf; buf = ""; return r; };
await sleep(200);
buf = "";
await cmd("HELO local");
let i = 0;
for (const [name, addr, subject, body, date, unsub, mid] of mails) {
  await cmd(`MAIL FROM:<${addr}>`);
  await cmd("RCPT TO:<alice@example.com>");
  await cmd("DATA");
  const msg = [`From: ${name} <${addr}>`, "To: alice@example.com", `Subject: ${subject}`, `Date: ${date}`, `Message-ID: ${mid ?? `<seed${i++}@seed.local>`}`, ...(unsub ? [`List-Unsubscribe: ${unsub}`] : []), "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", body, ".", ""].join("\r\n");
  console.log((await cmd(msg)).trim().split("\r\n").pop());
}
await cmd("QUIT");
sock.end();

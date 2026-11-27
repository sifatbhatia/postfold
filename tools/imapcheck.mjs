import tls from "node:tls";
const [, , user = "bob", query = "FETCH 1:* (BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT IN-REPLY-TO REFERENCES MESSAGE-ID)])", mailbox = "INBOX"] = process.argv;
const s = tls.connect({ host: "127.0.0.1", port: 3993, rejectUnauthorized: false });
let buf = "";
s.on("data", (d) => (buf += d.toString()));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(500);
for (const c of [`a1 LOGIN ${user} secret`, `a2 SELECT ${mailbox}`, `a3 ${query}`, "a4 LOGOUT"]) {
  s.write(c + "\r\n");
  await sleep(300);
}
console.log(buf.replace(/\r/g, "").split("\n").filter((l) => !l.startsWith("* OK") && !l.includes("CAPABILITY")).join("\n"));
s.end();

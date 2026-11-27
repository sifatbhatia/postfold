// usage: node scripts/repair.mjs <file> <badChar> <origChar> [--write]
import fs from "node:fs";
import path from "node:path";

const [file, bad, orig, flag] = process.argv.slice(2);
const root = path.resolve("src");
const dict = new Set();
const addTokens = (txt) => { for (const m of txt.matchAll(/[A-Za-z_$][A-Za-z0-9_$]*/g)) dict.add(m[0]); };
const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(f.name) && path.resolve(p) !== path.resolve(file)) addTokens(fs.readFileSync(p, "utf8")); } };
walk(root);
for (const lib of ["lib.es5.d.ts", "lib.dom.d.ts", "lib.es2015.core.d.ts", "lib.es2015.iterable.d.ts", "lib.es2017.string.d.ts", "lib.es2019.array.d.ts"]) {
  const p = path.join("node_modules", "typescript", "lib", lib);
  if (fs.existsSync(p)) addTokens(fs.readFileSync(p, "utf8"));
}
for (const p of ["node_modules/date-fns/index.d.ts", "node_modules/@types/react/index.d.ts"]) if (fs.existsSync(p)) addTokens(fs.readFileSync(p, "utf8"));
for (const w of "div span button input select option label a p h1 h2 h3 h4 ul li img svg path nav aside main section header footer textarea form table tr td th br hr pre code b i u em strong textarea iframe style".split(" ")) dict.add(w);
const src = fs.readFileSync(file, "utf8");
// words defined in the file itself that cannot contain the bad char are fine; words containing it are the problem
addTokens(src.split("\n").filter((l) => /^import /.test(l)).join("\n"));
for (const m of src.matchAll(/[A-Za-z0-9_$]+/g)) if (!m[0].includes(bad)) dict.add(m[0]);
for (const w of (process.env.EXTRA ?? "").split(",").filter(Boolean)) dict.add(w);
for (const w of [...dict]) if (bad === "l" && w.length <= 3 && w.startsWith(bad) && !["let", "log"].includes(w)) dict.delete(w);
dict.delete(bad);

const valid = (seg) => seg === "" || /^[0-9]+$/.test(seg) || (dict.has(seg) && seg !== bad);

function fixRun(run) {
  if (!run.includes(bad) || dict.has(run)) return run;
  const idx = [...run].map((c, i) => (c === bad ? i : -1)).filter((i) => i >= 0);
  if (idx.length > 10) return run;
  let best = null;
  for (let mask = 1; mask < 1 << idx.length; mask++) {
    const cut = new Set(idx.filter((_, k) => mask & (1 << k)));
    const segs = []; let cur = "";
    for (let i = 0; i < run.length; i++) { if (cut.has(i)) { segs.push(cur); cur = ""; } else cur += run[i]; }
    segs.push(cur);
    if (!segs.every(valid)) continue;
    const conv = cut.size;
    const nonEmpty = segs.filter((s) => s !== "").length;
    const score = conv * 10 - nonEmpty;
    if (!best || score < best.score) best = { score, cut };
  }
  if (!best) return run;
  return [...run].map((c, i) => (best.cut.has(i) ? orig : c)).join("");
}

const unresolved = new Map();
const out = src.replace(/[A-Za-z0-9_$]+/g, (run) => {
  if (!run.includes(bad)) return run;
  const r = fixRun(run);
  if (r === run && !dict.has(run) && run !== "") unresolved.set(run, (unresolved.get(run) ?? 0) + 1);
  return r;
});
if (flag === "--write") fs.writeFileSync(file, out);
console.log("unresolved runs (kept as-is, not in dictionary):");
console.log([...unresolved.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(" "));
const open = (out.match(/\(/g) ?? []).length, close = (out.match(/\)/g) ?? []).length;
console.log(`parens after repair: ( = ${open}, ) = ${close}`);

// usage: node scripts/repair_subst.mjs <file> <badChar> <origChar> [--write]
// Every <origChar> in the file was replaced by <badChar>. Rebuild words by turning some <badChar>s back, keeping dictionary words.
import fs from "node:fs";
import path from "node:path";

const [file, bad, orig, flag] = process.argv.slice(2);
const dict = new Set();
const camel = (s) => s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
const add = (txt) => { for (const m of txt.matchAll(/[A-Za-z_$][A-Za-z0-9_$]*/g)) { dict.add(m[0]); if (m[0].includes("_")) dict.add(camel(m[0])); } };
const walk = (d, re) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { if (f.name === "target" || f.name === "node_modules" || f.name === "gen") continue; const p = path.join(d, f.name); if (f.isDirectory()) walk(p, re); else if (re.test(f.name) && path.resolve(p) !== path.resolve(file)) add(fs.readFileSync(p, "utf8")); } };
walk("src", /\.(ts|tsx)$/);
walk("src-tauri/src", /\.rs$/);
for (const lib of ["lib.es5.d.ts", "lib.dom.d.ts", "lib.es2015.core.d.ts", "lib.es2015.iterable.d.ts"]) {
  const p = path.join("node_modules", "typescript", "lib", lib);
  if (fs.existsSync(p)) add(fs.readFileSync(p, "utf8"));
}
const src = fs.readFileSync(file, "utf8");
for (const w of (process.env.EXTRA ?? "").split(",").filter(Boolean)) dict.add(w);

const unresolved = new Map();
const changes = [];
const out = src.replace(/[A-Za-z0-9_$]+/g, (run) => {
  if (!run.includes(bad) || dict.has(run)) return run;
  const idx = [...run].map((c, i) => (c === bad ? i : -1)).filter((i) => i >= 0);
  if (idx.length > 12) return run;
  let best = null;
  for (let mask = 1; mask < 1 << idx.length; mask++) {
    const chars = [...run];
    let n = 0;
    idx.forEach((i, k) => { if (mask & (1 << k)) { chars[i] = orig; n++; } });
    const cand = chars.join("");
    if (dict.has(cand) && (!best || n < best.n)) best = { cand, n };
  }
  if (best) { changes.push(`${run}->${best.cand}`); return best.cand; }
  unresolved.set(run, (unresolved.get(run) ?? 0) + 1);
  return run;
});
if (flag === "--write") fs.writeFileSync(file, out);
console.log("changed:", changes.length);
console.log("unresolved runs (kept as-is):");
console.log([...unresolved.entries()].map(([k, v]) => `${k}:${v}`).join(" "));

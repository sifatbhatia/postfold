import fs from "node:fs";
const [a, b] = process.argv.slice(2);
const A = fs.readFileSync(a, "utf8").split("\n"), B = fs.readFileSync(b, "utf8").split("\n");
let n = 0;
A.forEach((la, i) => {
  const lb = B[i];
  for (let j = 0; j < la.length; j++) {
    if (la[j] !== lb[j]) {
      const before = lb.slice(0, j);
      const inStr = (before.match(/"/g) ?? []).length % 2 === 1 || (before.match(/'/g) ?? []).length % 2 === 1 || (before.match(/`/g) ?? []).length % 2 === 1;
      const prev = lb[j - 1] ?? "";
      if (inStr || /[A-Za-z]/.test(prev) && /[A-Za-z]/.test(lb[j + 1] ?? "")) { n++; console.log(`${i + 1}:${j} ${inStr ? "[str]" : "[word]"} ${lb.slice(Math.max(0, j - 28), j + 28).trim()}`); }
    }
  }
});
console.log("suspicious:", n);

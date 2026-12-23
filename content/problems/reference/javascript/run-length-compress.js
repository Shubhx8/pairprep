// MIT License - PairPrep Original Starter Problem Bank (run-length-compress)
const fs = require("node:fs");

function solve() {
  const s = fs.readFileSync(0, "utf8").trim();
  if (!s) return;
  const parts = [];
  let i = 0;
  while (i < s.length) {
    let j = i + 1;
    while (j < s.length && s[j] === s[i]) j++;
    parts.push(`${s[i]}${j - i}`);
    i = j;
  }
  const encoded = parts.join("");
  console.log(encoded.length < s.length ? encoded : s);
}

solve();

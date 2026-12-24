// MIT License - PairPrep Original Starter Problem Bank (subarray-sum-count)
const fs = require("node:fs");

function solve() {
  const tokens = fs.readFileSync(0, "utf8").trim().split(/\s+/);
  if (tokens.length < 2 || tokens[0] === "") return;
  const n = Number(tokens[0]);
  const target = Number(tokens[1]);
  const freq = new Map([[0, 1]]);
  let prefix = 0;
  let total = 0;
  for (let i = 0; i < n; i++) {
    prefix += Number(tokens[2 + i]);
    total += freq.get(prefix - target) ?? 0;
    freq.set(prefix, (freq.get(prefix) ?? 0) + 1);
  }
  console.log(String(total));
}

solve();

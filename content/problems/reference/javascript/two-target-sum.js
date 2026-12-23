// MIT License - PairPrep Original Starter Problem Bank (two-target-sum)
const fs = require("node:fs");

function solve() {
  const tokens = fs.readFileSync(0, "utf8").trim().split(/\s+/);
  if (tokens.length < 2 || tokens[0] === "") return;
  const n = Number(tokens[0]);
  const target = BigInt(tokens[1]);
  const seen = new Map();
  for (let j = 0; j < n; j++) {
    const val = BigInt(tokens[2 + j]);
    const need = target - val;
    if (seen.has(need)) {
      console.log(`${seen.get(need)} ${j}`);
      return;
    }
    if (!seen.has(val)) {
      seen.set(val, j);
    }
  }
  console.log("-1 -1");
}

solve();

// MIT License - PairPrep Original Starter Problem Bank (longest-unique-window)
const fs = require("node:fs");

function solve() {
  const raw = fs.readFileSync(0, "utf8");
  const s = raw.split(/\r?\n/)[0] ?? "";
  const lastSeen = new Map();
  let left = 0;
  let bestLen = 0;
  let bestStart = 0;
  for (let right = 0; right < s.length; right++) {
    const ch = s[right];
    const prev = lastSeen.get(ch);
    if (prev !== undefined && prev >= left) {
      left = prev + 1;
    }
    lastSeen.set(ch, right);
    const curLen = right - left + 1;
    if (curLen > bestLen) {
      bestLen = curLen;
      bestStart = left;
    }
  }
  console.log(`${bestLen} ${bestStart}`);
}

solve();

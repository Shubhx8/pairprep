// MIT License - PairPrep Original Starter Problem Bank (min-covering-segment)
const fs = require("node:fs");

function solve() {
  const lines = fs.readFileSync(0, "utf8").split(/\r?\n/);
  if (lines.length < 2) return;
  const s = lines[0];
  const t = lines[1];
  const need = new Map();
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    need.set(ch, (need.get(ch) ?? 0) + 1);
  }
  const required = need.size;
  let formed = 0;
  const win = new Map();
  let left = 0;
  let bestLen = s.length + 1;
  let bestStart = 0;

  for (let right = 0; right < s.length; right++) {
    const ch = s[right];
    const count = (win.get(ch) ?? 0) + 1;
    win.set(ch, count);
    if (need.has(ch) && count === need.get(ch)) {
      formed++;
    }
    while (formed === required) {
      const curLen = right - left + 1;
      if (curLen < bestLen) {
        bestLen = curLen;
        bestStart = left;
      }
      const drop = s[left];
      const nextCount = win.get(drop) - 1;
      win.set(drop, nextCount);
      if (need.has(drop) && nextCount < need.get(drop)) {
        formed--;
      }
      left++;
    }
  }

  console.log(bestLen > s.length ? "NONE" : s.slice(bestStart, bestStart + bestLen));
}

solve();

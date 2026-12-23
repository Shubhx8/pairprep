// MIT License - PairPrep Original Starter Problem Bank (merge-busy-intervals)
const fs = require("node:fs");

function solve() {
  const tokens = fs.readFileSync(0, "utf8").trim().split(/\s+/);
  if (tokens.length === 0 || tokens[0] === "") return;
  const m = Number(tokens[0]);
  if (m === 0) {
    console.log("0");
    return;
  }
  const intervals = [];
  for (let i = 0; i < m; i++) {
    intervals.push([Number(tokens[1 + 2 * i]), Number(tokens[2 + 2 * i])]);
  }
  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [[intervals[0][0], intervals[0][1]]];
  for (let i = 1; i < intervals.length; i++) {
    const [start, end] = intervals[i];
    const last = merged[merged.length - 1];
    if (start <= last[1]) {
      if (end > last[1]) last[1] = end;
    } else {
      merged.push([start, end]);
    }
  }
  const out = [String(merged.length)];
  for (const [start, end] of merged) {
    out.push(`${start} ${end}`);
  }
  process.stdout.write(`${out.join("\n")}\n`);
}

solve();

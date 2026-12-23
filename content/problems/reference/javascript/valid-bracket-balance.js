// MIT License - PairPrep Original Starter Problem Bank (valid-bracket-balance)
const fs = require("node:fs");

function solve() {
  const raw = fs.readFileSync(0, "utf8");
  const line = raw.split(/\r?\n/)[0] ?? "";
  const pairs = { ")": "(", "]": "[", "}": "{" };
  const stack = [];
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "(" || ch === "[" || ch === "{") {
      stack.push(ch);
    } else if (pairs[ch] !== undefined) {
      if (stack.length === 0 || stack.pop() !== pairs[ch]) {
        console.log("MISMATCH");
        return;
      }
    }
  }
  console.log(stack.length === 0 ? "BALANCED" : "MISMATCH");
}

solve();

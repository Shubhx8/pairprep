// MIT License - PairPrep Original Starter Problem Bank (rotate-slice-right)
const fs = require("node:fs");

function reverseSlice(arr, start, end) {
  while (start < end) {
    const tmp = arr[start];
    arr[start] = arr[end];
    arr[end] = tmp;
    start++;
    end--;
  }
}

function solve() {
  const tokens = fs.readFileSync(0, "utf8").trim().split(/\s+/);
  if (tokens.length < 4 || tokens[0] === "") return;
  const n = Number(tokens[0]);
  const l = Number(tokens[1]);
  const r = Number(tokens[2]);
  const k = Number(tokens[3]);
  const arr = tokens.slice(4, 4 + n);
  const len = r - l + 1;
  const shift = k % len;
  if (shift > 0) {
    reverseSlice(arr, l, r);
    reverseSlice(arr, l, l + shift - 1);
    reverseSlice(arr, l + shift, r);
  }
  console.log(arr.join(" "));
}

solve();

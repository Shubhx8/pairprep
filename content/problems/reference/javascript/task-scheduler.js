// eslint-disable-next-line @typescript-eslint/no-unused-vars
var leastInterval = function (tasks, n) {
  const cnt = new Int32Array(26);
  let maxF = 0;
  for (const t of tasks) {
    const f = ++cnt[t.charCodeAt(0) - 65];
    if (f > maxF) maxF = f;
  }
  let numMax = 0;
  for (const c of cnt) if (c === maxF) numMax++;
  return Math.max(tasks.length, (maxF - 1) * (n + 1) + numMax);
};

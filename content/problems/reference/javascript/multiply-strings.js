// eslint-disable-next-line @typescript-eslint/no-unused-vars
var multiply = function (a, b) {
  if (a === "0" || b === "0") return "0";
  const m = a.length,
    n = b.length;
  const res = new Int32Array(m + n);
  for (let i = m - 1; i >= 0; i--) {
    const d1 = a.charCodeAt(i) - 48;
    for (let j = n - 1; j >= 0; j--) {
      const p = d1 * (b.charCodeAt(j) - 48) + res[i + j + 1];
      res[i + j + 1] = p % 10;
      res[i + j] += (p / 10) | 0;
    }
  }
  let idx = 0;
  while (idx < res.length - 1 && res[idx] === 0) idx++;
  let out = "";
  for (; idx < res.length; idx++) out += res[idx];
  return out;
};

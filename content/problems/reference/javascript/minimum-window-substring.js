// eslint-disable-next-line @typescript-eslint/no-unused-vars
var minWindow = function (s, t) {
  if (!t || t.length > s.length) return "";
  const need = new Int32Array(128);
  const win = new Int32Array(128);
  let required = 0;
  for (let i = 0; i < t.length; i++) {
    if (need[t.charCodeAt(i)]++ === 0) required++;
  }
  let formed = 0,
    l = 0,
    bestLen = s.length + 1,
    bestL = 0;
  for (let r = 0; r < s.length; r++) {
    const c = s.charCodeAt(r);
    if (++win[c] === need[c] && need[c] > 0) formed++;
    while (formed === required) {
      if (r - l + 1 < bestLen) {
        bestLen = r - l + 1;
        bestL = l;
      }
      const lc = s.charCodeAt(l++);
      if (need[lc] > 0 && --win[lc] < need[lc]) formed--;
    }
  }
  return bestLen > s.length ? "" : s.slice(bestL, bestL + bestLen);
};

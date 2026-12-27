// eslint-disable-next-line @typescript-eslint/no-unused-vars
var checkInclusion = function (s1, s2) {
  const m = s1.length,
    n = s2.length;
  if (m > n) return false;
  const need = new Int32Array(26);
  const win = new Int32Array(26);
  for (let i = 0; i < m; i++) {
    need[s1.charCodeAt(i) - 97]++;
    win[s2.charCodeAt(i) - 97]++;
  }
  const eq = () => {
    for (let k = 0; k < 26; k++) if (need[k] !== win[k]) return false;
    return true;
  };
  if (eq()) return true;
  for (let i = m; i < n; i++) {
    win[s2.charCodeAt(i) - 97]++;
    win[s2.charCodeAt(i - m) - 97]--;
    if (eq()) return true;
  }
  return false;
};

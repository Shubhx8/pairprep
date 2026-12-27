// eslint-disable-next-line @typescript-eslint/no-unused-vars
var characterReplacement = function (s, k) {
  const cnt = new Int32Array(26);
  let l = 0,
    maxF = 0,
    best = 0;
  for (let r = 0; r < s.length; r++) {
    const idx = s.charCodeAt(r) - 65;
    if (++cnt[idx] > maxF) maxF = cnt[idx];
    while (r - l + 1 - maxF > k) {
      cnt[s.charCodeAt(l) - 65]--;
      l++;
    }
    if (r - l + 1 > best) best = r - l + 1;
  }
  return best;
};

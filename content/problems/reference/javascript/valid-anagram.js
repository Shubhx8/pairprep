// eslint-disable-next-line @typescript-eslint/no-unused-vars
var isAnagram = function (s, t) {
  if (s.length !== t.length) return false;
  const cnt = new Int32Array(26);
  for (let i = 0; i < s.length; i++) cnt[s.charCodeAt(i) - 97]++;
  for (let i = 0; i < t.length; i++) {
    const k = t.charCodeAt(i) - 97;
    if (--cnt[k] < 0) return false;
  }
  return true;
};

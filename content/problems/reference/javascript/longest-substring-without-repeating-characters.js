// eslint-disable-next-line @typescript-eslint/no-unused-vars
var lengthOfLongestSubstring = function (s) {
  const last = new Map();
  let l = 0,
    best = 0;
  for (let r = 0; r < s.length; r++) {
    const ch = s[r];
    const prev = last.get(ch);
    if (prev !== undefined && prev >= l) l = prev + 1;
    last.set(ch, r);
    if (r - l + 1 > best) best = r - l + 1;
  }
  return best;
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
var countSubstrings = function (s) {
  const n = s.length;
  let ans = 0;
  const expand = (l, r) => {
    let c = 0;
    while (l >= 0 && r < n && s[l] === s[r]) {
      c++;
      l--;
      r++;
    }
    return c;
  };
  for (let i = 0; i < n; i++) ans += expand(i, i) + expand(i, i + 1);
  return ans;
};

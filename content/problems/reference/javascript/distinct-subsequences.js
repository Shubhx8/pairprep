// eslint-disable-next-line @typescript-eslint/no-unused-vars
var numDistinct = function (s, t) {
  const n = t.length;
  const dp = new Array(n + 1).fill(0);
  dp[0] = 1;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    for (let j = n; j >= 1; j--) {
      if (ch === t.charCodeAt(j - 1)) dp[j] += dp[j - 1];
    }
  }
  return dp[n];
};

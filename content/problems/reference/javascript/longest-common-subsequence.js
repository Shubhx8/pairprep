// eslint-disable-next-line @typescript-eslint/no-unused-vars
var longestCommonSubsequence = function (t1, t2) {
  const m = t1.length,
    n = t2.length;
  const dp = new Int32Array(n + 1);
  for (let i = 0; i < m; i++) {
    let prev = 0;
    const ch = t1.charCodeAt(i);
    for (let j = 0; j < n; j++) {
      const tmp = dp[j + 1];
      if (ch === t2.charCodeAt(j)) dp[j + 1] = prev + 1;
      else if (dp[j] > dp[j + 1]) dp[j + 1] = dp[j];
      prev = tmp;
    }
  }
  return dp[n];
};

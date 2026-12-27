// eslint-disable-next-line @typescript-eslint/no-unused-vars
var minDistance = function (w1, w2) {
  const m = w1.length,
    n = w2.length;
  const dp = new Int32Array(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    const c1 = w1.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      if (c1 === w2.charCodeAt(j - 1)) dp[j] = prev;
      else dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[n];
};

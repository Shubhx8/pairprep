// eslint-disable-next-line @typescript-eslint/no-unused-vars
var uniquePathsWithObstacles = function (g) {
  const m = g.length,
    n = g[0].length;
  const dp = new Array(n).fill(0);
  dp[0] = g[0][0] === 1 ? 0 : 1;
  for (let r = 0; r < m; r++)
    for (let c = 0; c < n; c++) {
      if (g[r][c] === 1) dp[c] = 0;
      else if (c > 0) dp[c] += dp[c - 1];
    }
  return dp[n - 1];
};

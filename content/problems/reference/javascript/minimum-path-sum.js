// eslint-disable-next-line @typescript-eslint/no-unused-vars
var minPathSum = function (grid) {
  const m = grid.length,
    n = grid[0].length;
  const dp = new Array(n).fill(0);
  for (let r = 0; r < m; r++)
    for (let c = 0; c < n; c++) {
      if (r === 0 && c === 0) dp[c] = grid[0][0];
      else if (r === 0) dp[c] = dp[c - 1] + grid[r][c];
      else if (c === 0) dp[c] += grid[r][c];
      else dp[c] = Math.min(dp[c], dp[c - 1]) + grid[r][c];
    }
  return dp[n - 1];
};

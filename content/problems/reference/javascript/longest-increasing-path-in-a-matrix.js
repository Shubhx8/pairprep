// eslint-disable-next-line @typescript-eslint/no-unused-vars
var longestIncreasingPath = function (matrix) {
  const m = matrix.length,
    n = matrix[0].length;
  const memo = Array.from({ length: m }, () => new Int32Array(n));
  const dfs = (r, c) => {
    if (memo[r][c]) return memo[r][c];
    let best = 1;
    const v = matrix[r][c];
    for (const [dr, dc] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nr = r + dr,
        nc = c + dc;
      if (nr >= 0 && nr < m && nc >= 0 && nc < n && matrix[nr][nc] > v) {
        const cand = 1 + dfs(nr, nc);
        if (cand > best) best = cand;
      }
    }
    return (memo[r][c] = best);
  };
  let ans = 0;
  for (let r = 0; r < m; r++)
    for (let c = 0; c < n; c++) {
      const d = dfs(r, c);
      if (d > ans) ans = d;
    }
  return ans;
};

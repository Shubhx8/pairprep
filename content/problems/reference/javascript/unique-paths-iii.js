// eslint-disable-next-line @typescript-eslint/no-unused-vars
var uniquePathsIII = function (grid) {
  const m = grid.length,
    n = grid[0].length;
  let sr = 0,
    sc = 0,
    empty = 0;
  for (let r = 0; r < m; r++)
    for (let c = 0; c < n; c++) {
      if (grid[r][c] === 1) {
        sr = r;
        sc = c;
      } else if (grid[r][c] === 0) empty++;
    }
  const dfs = (r, c, rem) => {
    if (r < 0 || r >= m || c < 0 || c >= n || grid[r][c] === -1) return 0;
    if (grid[r][c] === 2) return rem === 0 ? 1 : 0;
    const orig = grid[r][c];
    grid[r][c] = -1;
    const nr = rem - (orig === 0 ? 1 : 0);
    const ans =
      dfs(r + 1, c, nr) + dfs(r - 1, c, nr) + dfs(r, c + 1, nr) + dfs(r, c - 1, nr);
    grid[r][c] = orig;
    return ans;
  };
  return dfs(sr, sc, empty);
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
var maxAreaOfIsland = function (grid) {
  const m = grid.length,
    n = grid[0].length;
  let best = 0;
  for (let r = 0; r < m; r++) {
    for (let c = 0; c < n; c++) {
      if (grid[r][c] === 1) {
        let area = 0,
          head = 0;
        const q = [[r, c]];
        grid[r][c] = 0;
        while (head < q.length) {
          const [cr, cc] = q[head++];
          area++;
          for (const [dr, dc] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ]) {
            const nr = cr + dr,
              nc = cc + dc;
            if (nr >= 0 && nr < m && nc >= 0 && nc < n && grid[nr][nc] === 1) {
              grid[nr][nc] = 0;
              q.push([nr, nc]);
            }
          }
        }
        if (area > best) best = area;
      }
    }
  }
  return best;
};

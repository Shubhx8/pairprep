// eslint-disable-next-line @typescript-eslint/no-unused-vars
var orangesRotting = function (grid) {
  const m = grid.length,
    n = grid[0].length;
  let fresh = 0,
    mins = 0,
    head = 0;
  const q = [];
  for (let r = 0; r < m; r++)
    for (let c = 0; c < n; c++) {
      if (grid[r][c] === 2) q.push([r, c, 0]);
      else if (grid[r][c] === 1) fresh++;
    }
  while (head < q.length) {
    const [r, c, t] = q[head++];
    mins = t;
    for (const [dr, dc] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nr = r + dr,
        nc = c + dc;
      if (nr >= 0 && nr < m && nc >= 0 && nc < n && grid[nr][nc] === 1) {
        grid[nr][nc] = 2;
        fresh--;
        q.push([nr, nc, t + 1]);
      }
    }
  }
  return fresh === 0 ? mins : -1;
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
var minCost = function (grid) {
  const m = grid.length,
    n = grid[0].length;
  const dirs = [
    [0, 1],
    [0, -1],
    [1, 0],
    [-1, 0],
  ];
  const dist = Array.from({ length: m }, () => new Int32Array(n).fill(1e9));
  dist[0][0] = 0;
  // Simple Dijkstra/bucket using two arrays for O(1) push_front/back without shift()
  const cur = [[0, 0]],
    nxt = [];
  let head = 0;
  while (head < cur.length || nxt.length) {
    if (head >= cur.length) {
      cur.length = 0;
      for (const x of nxt) cur.push(x);
      nxt.length = 0;
      head = 0;
    }
    const [r, c] = cur[head++];
    if (r === m - 1 && c === n - 1) return dist[r][c];
    for (let k = 0; k < 4; k++) {
      const nr = r + dirs[k][0],
        nc = c + dirs[k][1];
      if (nr >= 0 && nr < m && nc >= 0 && nc < n) {
        const w = grid[r][c] === k + 1 ? 0 : 1;
        if (dist[r][c] + w < dist[nr][nc]) {
          dist[nr][nc] = dist[r][c] + w;
          if (w === 0) cur.push([nr, nc]);
          else nxt.push([nr, nc]);
        }
      }
    }
  }
  return dist[m - 1][n - 1];
};

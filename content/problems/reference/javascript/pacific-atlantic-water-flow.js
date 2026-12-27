// eslint-disable-next-line @typescript-eslint/no-unused-vars
var pacificAtlantic = function (heights) {
  const m = heights.length,
    n = heights[0].length;
  const bfs = (starts) => {
    const vis = Array.from({ length: m }, () => new Uint8Array(n));
    const q = [];
    for (const [r, c] of starts)
      if (!vis[r][c]) {
        vis[r][c] = 1;
        q.push([r, c]);
      }
    let head = 0;
    while (head < q.length) {
      const [r, c] = q[head++];
      for (const [dr, dc] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nr = r + dr,
          nc = c + dc;
        if (
          nr >= 0 &&
          nr < m &&
          nc >= 0 &&
          nc < n &&
          !vis[nr][nc] &&
          heights[nr][nc] >= heights[r][c]
        ) {
          vis[nr][nc] = 1;
          q.push([nr, nc]);
        }
      }
    }
    return vis;
  };
  const pS = [],
    aS = [];
  for (let c = 0; c < n; c++) {
    pS.push([0, c]);
    aS.push([m - 1, c]);
  }
  for (let r = 0; r < m; r++) {
    pS.push([r, 0]);
    aS.push([r, n - 1]);
  }
  const pac = bfs(pS),
    atl = bfs(aS);
  const out = [];
  for (let r = 0; r < m; r++)
    for (let c = 0; c < n; c++) if (pac[r][c] && atl[r][c]) out.push([r, c]);
  return out;
};

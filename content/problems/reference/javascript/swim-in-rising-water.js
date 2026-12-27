// eslint-disable-next-line @typescript-eslint/no-unused-vars
var swimInWater = function (grid) {
  const n = grid.length;
  const vis = Array.from({ length: n }, () => new Uint8Array(n));
  const h = [[grid[0][0], 0, 0]];
  vis[0][0] = 1;
  const push = (x) => {
    h.push(x);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (h[p][0] <= h[i][0]) break;
      [h[p], h[i]] = [h[i], h[p]];
      i = p;
    }
  };
  const pop = () => {
    const t = h[0],
      l = h.pop();
    if (h.length) {
      h[0] = l;
      let i = 0;
      while (true) {
        let s = i,
          a = 2 * i + 1,
          b = 2 * i + 2;
        if (a < h.length && h[a][0] < h[s][0]) s = a;
        if (b < h.length && h[b][0] < h[s][0]) s = b;
        if (s === i) break;
        [h[s], h[i]] = [h[i], h[s]];
        i = s;
      }
    }
    return t;
  };
  let ans = 0;
  while (h.length) {
    const [e, r, c] = pop();
    if (e > ans) ans = e;
    if (r === n - 1 && c === n - 1) return ans;
    for (const [dr, dc] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nr = r + dr,
        nc = c + dc;
      if (nr >= 0 && nr < n && nc >= 0 && nc < n && !vis[nr][nc]) {
        vis[nr][nc] = 1;
        push([grid[nr][nc], nr, nc]);
      }
    }
  }
  return ans;
};

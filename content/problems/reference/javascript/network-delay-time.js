// eslint-disable-next-line @typescript-eslint/no-unused-vars
var networkDelayTime = function (times, n, k) {
  const adj = Array.from({ length: n + 1 }, () => []);
  for (const [u, v, w] of times) adj[u].push([v, w]);
  const dist = new Array(n + 1).fill(Infinity);
  dist[k] = 0;
  const h = [[0, k]];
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
  while (h.length) {
    const [d, u] = pop();
    if (d > dist[u]) continue;
    for (const [v, w] of adj[u]) {
      if (d + w < dist[v]) {
        dist[v] = d + w;
        push([dist[v], v]);
      }
    }
  }
  let mx = 0;
  for (let i = 1; i <= n; i++) if (dist[i] > mx) mx = dist[i];
  return mx === Infinity ? -1 : mx;
};

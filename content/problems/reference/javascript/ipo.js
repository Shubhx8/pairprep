// eslint-disable-next-line @typescript-eslint/no-unused-vars
var findMaximizedCapital = function (k, w, profits, capital) {
  const n = profits.length;
  const proj = new Array(n);
  for (let i = 0; i < n; i++) proj[i] = [capital[i], profits[i]];
  proj.sort((a, b) => a[0] - b[0]);
  const h = [];
  const push = (v) => {
    h.push(v);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (h[p] >= h[i]) break;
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
        if (a < h.length && h[a] > h[s]) s = a;
        if (b < h.length && h[b] > h[s]) s = b;
        if (s === i) break;
        [h[s], h[i]] = [h[i], h[s]];
        i = s;
      }
    }
    return t;
  };
  let i = 0;
  for (let step = 0; step < k; step++) {
    while (i < n && proj[i][0] <= w) push(proj[i++][1]);
    if (!h.length) break;
    w += pop();
  }
  return w;
};

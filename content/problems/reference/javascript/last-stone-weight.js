// eslint-disable-next-line @typescript-eslint/no-unused-vars
var lastStoneWeight = function (stones) {
  const h = [];
  const push = (v) => {
    h.push(v);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (h[p] >= h[i]) break;
      const t = h[p];
      h[p] = h[i];
      h[i] = t;
      i = p;
    }
  };
  const pop = () => {
    const top = h[0],
      last = h.pop();
    if (h.length) {
      h[0] = last;
      let i = 0;
      while (true) {
        let s = i,
          l = 2 * i + 1,
          r = 2 * i + 2;
        if (l < h.length && h[l] > h[s]) s = l;
        if (r < h.length && h[r] > h[s]) s = r;
        if (s === i) break;
        const t = h[s];
        h[s] = h[i];
        h[i] = t;
        i = s;
      }
    }
    return top;
  };
  for (const s of stones) push(s);
  while (h.length > 1) {
    const y = pop(),
      x = pop();
    if (y !== x) push(y - x);
  }
  return h.length ? h[0] : 0;
};

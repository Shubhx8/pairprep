// eslint-disable-next-line @typescript-eslint/no-unused-vars
var pickGifts = function (gifts, k) {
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
        [h[s], h[i]] = [h[i], h[s]];
        i = s;
      }
    }
    return top;
  };
  for (const g of gifts) push(g);
  for (let i = 0; i < k; i++) {
    const x = pop();
    if (x === 1) {
      push(1);
      break;
    }
    push(Math.floor(Math.sqrt(x)));
  }
  let total = 0;
  for (const v of h) total += v;
  return total;
};

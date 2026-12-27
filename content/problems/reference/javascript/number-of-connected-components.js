// eslint-disable-next-line @typescript-eslint/no-unused-vars
var countComponents = function (n, edges) {
  const p = Array.from({ length: n }, (_, i) => i);
  const find = (x) => {
    while (p[x] !== x) {
      p[x] = p[p[x]];
      x = p[x];
    }
    return x;
  };
  let comps = n;
  for (const [a, b] of edges) {
    const ra = find(a),
      rb = find(b);
    if (ra !== rb) {
      p[ra] = rb;
      comps--;
    }
  }
  return comps;
};

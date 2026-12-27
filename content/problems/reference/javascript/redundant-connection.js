// eslint-disable-next-line @typescript-eslint/no-unused-vars
var findRedundantConnection = function (edges) {
  const n = edges.length;
  const p = Array.from({ length: n + 1 }, (_, i) => i);
  const find = (x) => {
    while (p[x] !== x) {
      p[x] = p[p[x]];
      x = p[x];
    }
    return x;
  };
  for (const [a, b] of edges) {
    const ra = find(a),
      rb = find(b);
    if (ra === rb) return [a, b];
    p[ra] = rb;
  }
  return [];
};

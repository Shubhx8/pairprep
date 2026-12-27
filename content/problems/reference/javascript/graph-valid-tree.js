// eslint-disable-next-line @typescript-eslint/no-unused-vars
var validTree = function (n, edges) {
  if (edges.length !== n - 1) return false;
  const p = Array.from({ length: n }, (_, i) => i);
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
    if (ra === rb) return false;
    p[ra] = rb;
  }
  return true;
};

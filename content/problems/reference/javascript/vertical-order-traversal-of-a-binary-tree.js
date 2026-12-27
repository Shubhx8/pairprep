// eslint-disable-next-line @typescript-eslint/no-unused-vars
var verticalTraversal = function (root) {
  if (!root) return [];
  const nodes = [];
  const q = [[root, 0, 0]];
  let head = 0;
  while (head < q.length) {
    const [node, r, c] = q[head++];
    nodes.push([c, r, node.val]);
    if (node.left) q.push([node.left, r + 1, c - 1]);
    if (node.right) q.push([node.right, r + 1, c + 1]);
  }
  nodes.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const out = [];
  let prevC = -Infinity;
  for (const [c, , val] of nodes) {
    if (out.length === 0 || c !== prevC) {
      out.push([]);
      prevC = c;
    }
    out[out.length - 1].push(val);
  }
  return out;
};

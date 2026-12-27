// eslint-disable-next-line @typescript-eslint/no-unused-vars
var maxDepth = function (root) {
  if (!root) return 0;
  let depth = 0,
    q = [root];
  while (q.length) {
    depth++;
    const next = [];
    for (const n of q) {
      if (n.left) next.push(n.left);
      if (n.right) next.push(n.right);
    }
    q = next;
  }
  return depth;
};

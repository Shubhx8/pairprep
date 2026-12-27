// eslint-disable-next-line @typescript-eslint/no-unused-vars
var rightSideView = function (root) {
  if (!root) return [];
  const out = [];
  let q = [root];
  while (q.length) {
    out.push(q[q.length - 1].val);
    const next = [];
    for (const n of q) {
      if (n.left) next.push(n.left);
      if (n.right) next.push(n.right);
    }
    q = next;
  }
  return out;
};

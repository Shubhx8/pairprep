// eslint-disable-next-line @typescript-eslint/no-unused-vars
var isSubtree = function (root, subRoot) {
  const same = (a, b) => {
    const st = [[a, b]];
    while (st.length) {
      const [x, y] = st.pop();
      if (!x && !y) continue;
      if (!x || !y || x.val !== y.val) return false;
      st.push([x.left, y.left], [x.right, y.right]);
    }
    return true;
  };
  const q = [root];
  let head = 0;
  while (head < q.length) {
    const node = q[head++];
    if (!node) continue;
    if (node.val === subRoot.val && same(node, subRoot)) return true;
    if (node.left) q.push(node.left);
    if (node.right) q.push(node.right);
  }
  return false;
};

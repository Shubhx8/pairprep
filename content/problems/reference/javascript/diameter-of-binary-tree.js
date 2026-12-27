// eslint-disable-next-line @typescript-eslint/no-unused-vars
var diameterOfBinaryTree = function (root) {
  if (!root) return 0;
  let best = 0;
  const h = new Map();
  const st = [[root, false]];
  while (st.length) {
    const [node, vis] = st.pop();
    if (vis) {
      const lh = node.left ? h.get(node.left) : 0;
      const rh = node.right ? h.get(node.right) : 0;
      if (lh + rh > best) best = lh + rh;
      h.set(node, 1 + Math.max(lh, rh));
    } else {
      st.push([node, true]);
      if (node.left) st.push([node.left, false]);
      if (node.right) st.push([node.right, false]);
    }
  }
  return best;
};

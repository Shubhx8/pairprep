// eslint-disable-next-line @typescript-eslint/no-unused-vars
var isBalanced = function (root) {
  if (!root) return true;
  const h = new Map();
  const st = [[root, false]];
  while (st.length) {
    const [node, vis] = st.pop();
    if (vis) {
      const lh = node.left ? h.get(node.left) : 0;
      const rh = node.right ? h.get(node.right) : 0;
      if (Math.abs(lh - rh) > 1) return false;
      h.set(node, 1 + Math.max(lh, rh));
    } else {
      st.push([node, true]);
      if (node.left) st.push([node.left, false]);
      if (node.right) st.push([node.right, false]);
    }
  }
  return true;
};

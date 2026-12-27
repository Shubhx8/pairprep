// eslint-disable-next-line @typescript-eslint/no-unused-vars
var maxPathSum = function (root) {
  let best = root.val;
  const gain = new Map();
  const st = [[root, false]];
  while (st.length) {
    const [node, vis] = st.pop();
    if (vis) {
      const lg = node.left ? Math.max(0, gain.get(node.left)) : 0;
      const rg = node.right ? Math.max(0, gain.get(node.right)) : 0;
      if (node.val + lg + rg > best) best = node.val + lg + rg;
      gain.set(node, node.val + Math.max(lg, rg));
    } else {
      st.push([node, true]);
      if (node.left) st.push([node.left, false]);
      if (node.right) st.push([node.right, false]);
    }
  }
  return best;
};

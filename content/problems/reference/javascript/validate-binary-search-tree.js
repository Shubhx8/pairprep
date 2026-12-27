// eslint-disable-next-line @typescript-eslint/no-unused-vars
var isValidBST = function (root) {
  const st = [[root, -Infinity, Infinity]];
  while (st.length) {
    const [node, lo, hi] = st.pop();
    if (!(node.val > lo && node.val < hi)) return false;
    if (node.left) st.push([node.left, lo, node.val]);
    if (node.right) st.push([node.right, node.val, hi]);
  }
  return true;
};

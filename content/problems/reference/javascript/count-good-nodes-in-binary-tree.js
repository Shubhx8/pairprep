// eslint-disable-next-line @typescript-eslint/no-unused-vars
var goodNodes = function (root) {
  if (!root) return 0;
  let count = 0;
  const st = [[root, root.val]];
  while (st.length) {
    let [node, mx] = st.pop();
    if (node.val >= mx) {
      count++;
      mx = node.val;
    }
    if (node.left) st.push([node.left, mx]);
    if (node.right) st.push([node.right, mx]);
  }
  return count;
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
var isSymmetric = function (root) {
  if (!root) return true;
  const st = [[root.left, root.right]];
  while (st.length) {
    const [a, b] = st.pop();
    if (!a && !b) continue;
    if (!a || !b || a.val !== b.val) return false;
    st.push([a.left, b.right], [a.right, b.left]);
  }
  return true;
};

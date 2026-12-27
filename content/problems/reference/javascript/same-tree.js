// eslint-disable-next-line @typescript-eslint/no-unused-vars
var isSameTree = function (p, q) {
  const st = [[p, q]];
  while (st.length) {
    const [a, b] = st.pop();
    if (!a && !b) continue;
    if (!a || !b || a.val !== b.val) return false;
    st.push([a.left, b.left], [a.right, b.right]);
  }
  return true;
};

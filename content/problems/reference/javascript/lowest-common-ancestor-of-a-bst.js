// eslint-disable-next-line @typescript-eslint/no-unused-vars
var lowestCommonAncestor = function (root, p, q) {
  const lo = Math.min(p, q),
    hi = Math.max(p, q);
  let cur = root;
  while (cur) {
    if (hi < cur.val) cur = cur.left;
    else if (lo > cur.val) cur = cur.right;
    else return cur.val;
  }
  return 0;
};

/* global TreeNode */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
var buildTree = function (preorder, inorder) {
  const pos = new Map();
  for (let i = 0; i < inorder.length; i++) pos.set(inorder[i], i);
  let idx = 0;
  const build = (lo, hi) => {
    if (lo > hi) return null;
    const val = preorder[idx++];
    const node = new TreeNode(val);
    const mid = pos.get(val);
    node.left = build(lo, mid - 1);
    node.right = build(mid + 1, hi);
    return node;
  };
  return build(0, inorder.length - 1);
};

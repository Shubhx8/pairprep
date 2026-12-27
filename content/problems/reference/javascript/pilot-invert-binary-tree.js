// eslint-disable-next-line @typescript-eslint/no-unused-vars
var invertTree = function (root) {
  if (!root) return null;
  const left = invertTree(root.right);
  const right = invertTree(root.left);
  root.left = left;
  root.right = right;
  return root;
};

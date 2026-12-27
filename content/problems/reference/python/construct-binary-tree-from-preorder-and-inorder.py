class Solution:
    def buildTree(self, preorder: List[int], inorder: List[int]) -> Optional[TreeNode]:
        pos = {v: i for i, v in enumerate(inorder)}
        idx = [0]
        def build(lo: int, hi: int) -> Optional[TreeNode]:
            if lo > hi:
                return None
            val = preorder[idx[0]]
            idx[0] += 1
            node = TreeNode(val)
            mid = pos[val]
            node.left = build(lo, mid - 1)
            node.right = build(mid + 1, hi)
            return node
        return build(0, len(inorder) - 1)

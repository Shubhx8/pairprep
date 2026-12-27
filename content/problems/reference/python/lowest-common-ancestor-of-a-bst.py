class Solution:
    def lowestCommonAncestor(self, root: Optional[TreeNode], p: int, q: int) -> int:
        lo, hi = (p, q) if p < q else (q, p)
        cur = root
        while cur:
            if hi < cur.val:
                cur = cur.left
            elif lo > cur.val:
                cur = cur.right
            else:
                return cur.val
        return 0

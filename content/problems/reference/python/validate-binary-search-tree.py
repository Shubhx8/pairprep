class Solution:
    def isValidBST(self, root: Optional[TreeNode]) -> bool:
        st: List[Tuple[TreeNode, float, float]] = [(root, float('-inf'), float('inf'))]
        while st:
            node, lo, hi = st.pop()
            if not (lo < node.val < hi):
                return False
            if node.left: st.append((node.left, lo, node.val))
            if node.right: st.append((node.right, node.val, hi))
        return True

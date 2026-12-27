class Solution:
    def isSymmetric(self, root: Optional[TreeNode]) -> bool:
        if not root:
            return True
        st = [(root.left, root.right)]
        while st:
            a, b = st.pop()
            if not a and not b: continue
            if not a or not b or a.val != b.val: return False
            st.append((a.left, b.right))
            st.append((a.right, b.left))
        return True

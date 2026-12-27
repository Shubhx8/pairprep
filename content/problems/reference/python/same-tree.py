class Solution:
    def isSameTree(self, p: Optional[TreeNode], q: Optional[TreeNode]) -> bool:
        st = [(p, q)]
        while st:
            a, b = st.pop()
            if not a and not b:
                continue
            if not a or not b or a.val != b.val:
                return False
            st.append((a.left, b.left))
            st.append((a.right, b.right))
        return True

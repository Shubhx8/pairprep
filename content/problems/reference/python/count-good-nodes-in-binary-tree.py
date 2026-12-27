class Solution:
    def goodNodes(self, root: Optional[TreeNode]) -> int:
        if not root:
            return 0
        count = 0
        st = [(root, root.val)]
        while st:
            node, mx = st.pop()
            if node.val >= mx:
                count += 1
                mx = node.val
            if node.left: st.append((node.left, mx))
            if node.right: st.append((node.right, mx))
        return count

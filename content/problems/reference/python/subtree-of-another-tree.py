class Solution:
    def isSubtree(self, root: Optional[TreeNode], subRoot: Optional[TreeNode]) -> bool:
        def same(a: Optional[TreeNode], b: Optional[TreeNode]) -> bool:
            st = [(a, b)]
            while st:
                x, y = st.pop()
                if not x and not y: continue
                if not x or not y or x.val != y.val: return False
                st.append((x.left, y.left))
                st.append((x.right, y.right))
            return True
        q = collections.deque([root])
        while q:
            node = q.popleft()
            if not node: continue
            if node.val == subRoot.val and same(node, subRoot):
                return True
            if node.left: q.append(node.left)
            if node.right: q.append(node.right)
        return False

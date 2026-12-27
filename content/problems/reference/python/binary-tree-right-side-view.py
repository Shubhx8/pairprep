class Solution:
    def rightSideView(self, root: Optional[TreeNode]) -> List[int]:
        if not root:
            return []
        out: List[int] = []
        q = collections.deque([root])
        while q:
            sz = len(q)
            for i in range(sz):
                node = q.popleft()
                if i == sz - 1:
                    out.append(node.val)
                if node.left: q.append(node.left)
                if node.right: q.append(node.right)
        return out

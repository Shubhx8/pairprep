class Solution:
    def verticalTraversal(self, root: Optional[TreeNode]) -> List[List[int]]:
        if not root:
            return []
        nodes: List[Tuple[int, int, int]] = []
        q = collections.deque([(root, 0, 0)])
        while q:
            node, r, c = q.popleft()
            nodes.append((c, r, node.val))
            if node.left: q.append((node.left, r + 1, c - 1))
            if node.right: q.append((node.right, r + 1, c + 1))
        nodes.sort()
        out: List[List[int]] = []
        prev_c = None
        for c, r, val in nodes:
            if c != prev_c:
                out.append([])
                prev_c = c
            out[-1].append(val)
        return out

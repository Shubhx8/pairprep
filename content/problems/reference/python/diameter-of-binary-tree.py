class Solution:
    def diameterOfBinaryTree(self, root: Optional[TreeNode]) -> int:
        if not root:
            return 0
        best = 0
        st: List[Tuple[TreeNode, bool]] = [(root, False)]
        height: Dict[int, int] = {}
        while st:
            node, visited = st.pop()
            if visited:
                lh = height.get(id(node.left), 0) if node.left else 0
                rh = height.get(id(node.right), 0) if node.right else 0
                if lh + rh > best:
                    best = lh + rh
                height[id(node)] = 1 + (lh if lh > rh else rh)
            else:
                st.append((node, True))
                if node.left: st.append((node.left, False))
                if node.right: st.append((node.right, False))
        return best

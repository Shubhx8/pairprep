class Solution:
    def isBalanced(self, root: Optional[TreeNode]) -> bool:
        if not root:
            return True
        h: Dict[int, int] = {}
        st: List[Tuple[TreeNode, bool]] = [(root, False)]
        while st:
            node, vis = st.pop()
            if vis:
                lh = h.get(id(node.left), 0) if node.left else 0
                rh = h.get(id(node.right), 0) if node.right else 0
                if abs(lh - rh) > 1:
                    return False
                h[id(node)] = 1 + (lh if lh > rh else rh)
            else:
                st.append((node, True))
                if node.left: st.append((node.left, False))
                if node.right: st.append((node.right, False))
        return True

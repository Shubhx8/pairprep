class Solution:
    def maxPathSum(self, root: Optional[TreeNode]) -> int:
        best = root.val
        gain: Dict[int, int] = {}
        st: List[Tuple[TreeNode, bool]] = [(root, False)]
        while st:
            node, vis = st.pop()
            if vis:
                lg = max(0, gain.get(id(node.left), 0)) if node.left else 0
                rg = max(0, gain.get(id(node.right), 0)) if node.right else 0
                cand = node.val + lg + rg
                if cand > best:
                    best = cand
                gain[id(node)] = node.val + (lg if lg > rg else rg)
            else:
                st.append((node, True))
                if node.left: st.append((node.left, False))
                if node.right: st.append((node.right, False))
        return best

class Solution:
    def countComponents(self, n: int, edges: List[List[int]]) -> int:
        p = list(range(n))
        def find(x: int) -> int:
            while p[x] != x:
                p[x] = p[p[x]]
                x = p[x]
            return x
        comps = n
        for a, b in edges:
            ra, rb = find(a), find(b)
            if ra != rb:
                p[ra] = rb
                comps -= 1
        return comps

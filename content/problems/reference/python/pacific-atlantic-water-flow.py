class Solution:
    def pacificAtlantic(self, heights: List[List[int]]) -> List[List[int]]:
        m, n = len(heights), len(heights[0])
        def bfs(starts: List[Tuple[int, int]]) -> Set[Tuple[int, int]]:
            vis = set(starts)
            q = collections.deque(starts)
            while q:
                r, c = q.popleft()
                for dr, dc in ((1,0),(-1,0),(0,1),(0,-1)):
                    nr, nc = r + dr, c + dc
                    if 0 <= nr < m and 0 <= nc < n and (nr, nc) not in vis and heights[nr][nc] >= heights[r][c]:
                        vis.add((nr, nc))
                        q.append((nr, nc))
            return vis
        pac = bfs([(0, c) for c in range(n)] + [(r, 0) for r in range(m)])
        atl = bfs([(m - 1, c) for c in range(n)] + [(r, n - 1) for r in range(m)])
        return [[r, c] for r, c in pac & atl]

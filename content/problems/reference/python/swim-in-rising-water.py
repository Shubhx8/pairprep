class Solution:
    def swimInWater(self, grid: List[List[int]]) -> int:
        n = len(grid)
        vis = [[False] * n for _ in range(n)]
        vis[0][0] = True
        heap = [(grid[0][0], 0, 0)]
        ans = 0
        while heap:
            elev, r, c = heapq.heappop(heap)
            if elev > ans: ans = elev
            if r == n - 1 and c == n - 1:
                return ans
            for dr, dc in ((1,0),(-1,0),(0,1),(0,-1)):
                nr, nc = r + dr, c + dc
                if 0 <= nr < n and 0 <= nc < n and not vis[nr][nc]:
                    vis[nr][nc] = True
                    heapq.heappush(heap, (grid[nr][nc], nr, nc))
        return ans

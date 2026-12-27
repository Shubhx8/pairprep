class Solution:
    def uniquePathsIII(self, grid: List[List[int]]) -> int:
        m, n = len(grid), len(grid[0])
        sr = sc = empty = 0
        for r in range(m):
            for c in range(n):
                if grid[r][c] == 1:
                    sr, sc = r, c
                elif grid[r][c] == 0:
                    empty += 1
        def dfs(r: int, c: int, rem: int) -> int:
            if r < 0 or r >= m or c < 0 or c >= n or grid[r][c] == -1:
                return 0
            if grid[r][c] == 2:
                return 1 if rem == 0 else 0
            orig = grid[r][c]
            grid[r][c] = -1
            next_rem = rem - (1 if orig == 0 else 0)
            ans = dfs(r+1, c, next_rem) + dfs(r-1, c, next_rem) + dfs(r, c+1, next_rem) + dfs(r, c-1, next_rem)
            grid[r][c] = orig
            return ans
        return dfs(sr, sc, empty)

class Solution:
    def minPathSum(self, grid: List[List[int]]) -> int:
        m, n = len(grid), len(grid[0])
        dp = [0] * n
        for r in range(m):
            for c in range(n):
                if r == 0 and c == 0:
                    dp[c] = grid[0][0]
                elif r == 0:
                    dp[c] = dp[c - 1] + grid[r][c]
                elif c == 0:
                    dp[c] = dp[c] + grid[r][c]
                else:
                    dp[c] = min(dp[c], dp[c - 1]) + grid[r][c]
        return dp[-1]

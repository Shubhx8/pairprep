class Solution:
    def findTargetSumWays(self, nums: List[int], target: int) -> int:
        total = sum(nums)
        if abs(target) > total or (total + target) & 1:
            return 0
        s = (total + target) // 2
        dp = [0] * (s + 1)
        dp[0] = 1
        for x in nums:
            for v in range(s, x - 1, -1):
                dp[v] += dp[v - x]
        return dp[s]

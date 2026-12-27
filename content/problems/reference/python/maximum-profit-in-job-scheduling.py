class Solution:
    def jobScheduling(self, startTime: List[int], endTime: List[int], profit: List[int]) -> int:
        jobs = sorted(zip(endTime, startTime, profit))
        ends = [0]
        dp = [0]
        for e, s, p in jobs:
            idx = bisect_right(ends, s) - 1
            best = max(dp[-1], dp[idx] + p)
            ends.append(e)
            dp.append(best)
        return dp[-1]

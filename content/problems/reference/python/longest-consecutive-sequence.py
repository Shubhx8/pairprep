class Solution:
    def longestConsecutive(self, nums: List[int]) -> int:
        s = set(nums)
        best = 0
        for x in s:
            if x - 1 not in s:
                cur = x
                while cur in s:
                    cur += 1
                best = max(best, cur - x)
        return best

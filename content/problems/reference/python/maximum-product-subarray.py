class Solution:
    def maxProduct(self, nums: List[int]) -> int:
        best = cur_min = cur_max = nums[0]
        for x in nums[1:]:
            if x < 0:
                cur_min, cur_max = cur_max, cur_min
            cur_max = max(x, cur_max * x)
            cur_min = min(x, cur_min * x)
            if cur_max > best:
                best = cur_max
        return best

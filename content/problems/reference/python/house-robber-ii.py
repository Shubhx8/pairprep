class Solution:
    def rob(self, nums: List[int]) -> int:
        if len(nums) == 1:
            return nums[0]
        def line(arr: List[int]) -> int:
            p2 = p1 = 0
            for x in arr:
                p2, p1 = p1, max(p1, p2 + x)
            return p1
        return max(line(nums[:-1]), line(nums[1:]))

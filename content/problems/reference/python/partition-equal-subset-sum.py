class Solution:
    def canPartition(self, nums: List[int]) -> bool:
        total = sum(nums)
        if total & 1:
            return False
        target = total // 2
        bits = 1
        for x in nums:
            bits |= bits << x
        return bool((bits >> target) & 1)

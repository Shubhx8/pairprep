class Solution:
    def subarraySum(self, nums: List[int], k: int) -> int:
        counts: Dict[int, int] = {0: 1}
        prefix = 0
        ans = 0
        for x in nums:
            prefix += x
            ans += counts.get(prefix - k, 0)
            counts[prefix] = counts.get(prefix, 0) + 1
        return ans

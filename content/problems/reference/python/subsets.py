class Solution:
    def subsets(self, nums: List[int]) -> List[List[int]]:
        out: List[List[int]] = [[]]
        for x in nums:
            out.extend([s + [x] for s in out])
        return out

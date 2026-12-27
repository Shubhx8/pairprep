class Solution:
    def permute(self, nums: List[int]) -> List[List[int]]:
        out: List[List[int]] = []
        def dfs(i: int) -> None:
            if i == len(nums):
                out.append(list(nums))
                return
            for j in range(i, len(nums)):
                nums[i], nums[j] = nums[j], nums[i]
                dfs(i + 1)
                nums[i], nums[j] = nums[j], nums[i]
        dfs(0)
        return out

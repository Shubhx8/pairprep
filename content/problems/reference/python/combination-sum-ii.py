class Solution:
    def combinationSum2(self, candidates: List[int], target: int) -> List[List[int]]:
        candidates.sort()
        out: List[List[int]] = []
        path: List[int] = []
        def dfs(start: int, rem: int) -> None:
            if rem == 0:
                out.append(list(path))
                return
            for i in range(start, len(candidates)):
                if i > start and candidates[i] == candidates[i - 1]:
                    continue
                c = candidates[i]
                if c > rem:
                    break
                path.append(c)
                dfs(i + 1, rem - c)
                path.pop()
        dfs(0, target)
        return out

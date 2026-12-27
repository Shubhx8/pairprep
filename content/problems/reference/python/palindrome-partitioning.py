class Solution:
    def partition(self, s: str) -> List[List[str]]:
        n = len(s)
        out: List[List[str]] = []
        path: List[str] = []
        def dfs(i: int) -> None:
            if i == n:
                out.append(list(path))
                return
            for j in range(i, n):
                sub = s[i:j+1]
                if sub == sub[::-1]:
                    path.append(sub)
                    dfs(j + 1)
                    path.pop()
        dfs(0)
        return out

class Solution:
    def totalFruit(self, fruits: List[int]) -> int:
        cnt: Dict[int, int] = {}
        l = best = 0
        for r, f in enumerate(fruits):
            cnt[f] = cnt.get(f, 0) + 1
            while len(cnt) > 2:
                lf = fruits[l]
                cnt[lf] -= 1
                if cnt[lf] == 0:
                    del cnt[lf]
                l += 1
            if r - l + 1 > best:
                best = r - l + 1
        return best

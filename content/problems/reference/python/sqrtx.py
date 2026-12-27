class Solution:
    def mySqrt(self, x: int) -> int:
        if x < 2: return x
        lo, hi = 1, x // 2
        while lo <= hi:
            m = (lo + hi) // 2
            sq = m * m
            if sq == x: return m
            if sq < x: lo = m + 1
            else: hi = m - 1
        return hi

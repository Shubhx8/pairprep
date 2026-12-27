class Solution:
    def myPow(self, x: float, n: int) -> float:
        e = n
        if e < 0:
            x = 1.0 / x
            e = -e
        res = 1.0
        while e > 0:
            if e & 1: res *= x
            x *= x
            e >>= 1
        return res

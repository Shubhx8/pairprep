class Solution:
    def countPrimes(self, n: int) -> int:
        if n <= 2: return 0
        sieve = bytearray([1]) * n
        sieve[0] = sieve[1] = 0
        p = 2
        while p * p < n:
            if sieve[p]:
                sieve[p * p:n:p] = bytearray(len(range(p * p, n, p)))
            p += 1
        return sum(sieve)

class Solution {
public:
    int countPrimes(int n) {
        if (n <= 2) return 0;
        vector<uint8_t> sieve(n, 1);
        sieve[0] = sieve[1] = 0;
        for (int p = 2; p * p < n; ++p)
            if (sieve[p])
                for (int m = p * p; m < n; m += p) sieve[m] = 0;
        int cnt = 0;
        for (uint8_t v : sieve) cnt += v;
        return cnt;
    }
};

class Solution {
public:
    int mySqrt(int x) {
        if (x < 2) return x;
        long long lo = 1, hi = x / 2;
        while (lo <= hi) {
            long long m = lo + (hi - lo) / 2;
            long long sq = m * m;
            if (sq == x) return static_cast<int>(m);
            if (sq < x) lo = m + 1;
            else hi = m - 1;
        }
        return static_cast<int>(hi);
    }
};

class Solution {
public:
    int hammingWeight(int n) {
        int cnt = 0;
        unsigned int u = static_cast<unsigned int>(n);
        while (u) { u &= u - 1; ++cnt; }
        return cnt;
    }
};

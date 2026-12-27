class Solution {
public:
    int getSum(int a, int b) {
        unsigned int ua = static_cast<unsigned int>(a), ub = static_cast<unsigned int>(b);
        while (ub != 0) {
            unsigned int carry = (ua & ub) << 1;
            ua ^= ub;
            ub = carry;
        }
        return static_cast<int>(ua);
    }
};

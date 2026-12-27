class Solution {
public:
    int longestConsecutive(vector<int>& nums) {
        unordered_set<long long> s(nums.begin(), nums.end());
        int best = 0;
        for (long long x : s) {
            if (!s.count(x - 1)) {
                long long cur = x;
                while (s.count(cur)) ++cur;
                best = max(best, static_cast<int>(cur - x));
            }
        }
        return best;
    }
};

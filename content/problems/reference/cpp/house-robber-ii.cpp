class Solution {
public:
    int line(vector<int>& nums, int l, int r) {
        int p2 = 0, p1 = 0;
        for (int i = l; i < r; ++i) { int c = max(p1, p2 + nums[i]); p2 = p1; p1 = c; }
        return p1;
    }
    int rob(vector<int>& nums) {
        if (nums.size() == 1) return nums[0];
        int n = static_cast<int>(nums.size());
        return max(line(nums, 0, n - 1), line(nums, 1, n));
    }
};

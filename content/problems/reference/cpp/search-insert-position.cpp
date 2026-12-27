class Solution {
public:
    int searchInsert(vector<int>& nums, int target) {
        int l = 0, r = static_cast<int>(nums.size());
        while (l < r) {
            int m = l + (r - l) / 2;
            if (nums[m] < target) l = m + 1;
            else r = m;
        }
        return l;
    }
};

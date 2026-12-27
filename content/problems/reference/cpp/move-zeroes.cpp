class Solution {
public:
    void moveZeroes(vector<int>& nums) {
        int w = 0;
        for (int r = 0; r < static_cast<int>(nums.size()); ++r) {
            if (nums[r] != 0) {
                swap(nums[w++], nums[r]);
            }
        }
    }
};

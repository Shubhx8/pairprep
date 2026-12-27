class Solution {
public:
    int missingNumber(vector<int>& nums) {
        int x = static_cast<int>(nums.size());
        for (int i = 0; i < static_cast<int>(nums.size()); ++i) x ^= i ^ nums[i];
        return x;
    }
};

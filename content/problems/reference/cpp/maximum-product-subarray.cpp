class Solution {
public:
    int maxProduct(vector<int>& nums) {
        int best = nums[0], curMin = nums[0], curMax = nums[0];
        for (size_t i = 1; i < nums.size(); ++i) {
            int x = nums[i];
            if (x < 0) swap(curMin, curMax);
            curMax = max(x, curMax * x);
            curMin = min(x, curMin * x);
            best = max(best, curMax);
        }
        return best;
    }
};

class Solution {
public:
    int findTargetSumWays(vector<int>& nums, int target) {
        int total = 0;
        for (int x : nums) total += x;
        if (abs(target) > total || ((total + target) & 1)) return 0;
        int s = (total + target) / 2;
        vector<int> dp(s + 1, 0);
        dp[0] = 1;
        for (int x : nums)
            for (int v = s; v >= x; --v)
                dp[v] += dp[v - x];
        return dp[s];
    }
};

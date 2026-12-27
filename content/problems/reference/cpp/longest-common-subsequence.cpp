class Solution {
public:
    int longestCommonSubsequence(string& t1, string& t2) {
        int m = static_cast<int>(t1.size()), n = static_cast<int>(t2.size());
        vector<int> dp(n + 1, 0);
        for (int i = 0; i < m; ++i) {
            int prev = 0;
            for (int j = 0; j < n; ++j) {
                int tmp = dp[j + 1];
                if (t1[i] == t2[j]) dp[j + 1] = prev + 1;
                else dp[j + 1] = max(dp[j + 1], dp[j]);
                prev = tmp;
            }
        }
        return dp[n];
    }
};

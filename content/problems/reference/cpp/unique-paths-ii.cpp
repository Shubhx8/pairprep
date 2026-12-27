class Solution {
public:
    int uniquePathsWithObstacles(vector<vector<int>>& g) {
        int m = static_cast<int>(g.size()), n = static_cast<int>(g[0].size());
        vector<long long> dp(n, 0);
        dp[0] = g[0][0] == 1 ? 0 : 1;
        for (int r = 0; r < m; ++r)
            for (int c = 0; c < n; ++c) {
                if (g[r][c] == 1) dp[c] = 0;
                else if (c > 0) dp[c] += dp[c - 1];
            }
        return static_cast<int>(dp[n - 1]);
    }
};

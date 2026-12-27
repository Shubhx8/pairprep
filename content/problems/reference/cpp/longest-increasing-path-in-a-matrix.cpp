class Solution {
public:
    int dfs(vector<vector<int>>& mat, vector<vector<int>>& memo, int r, int c) {
        if (memo[r][c]) return memo[r][c];
        int m = static_cast<int>(mat.size()), n = static_cast<int>(mat[0].size()), best = 1;
        int dr[4] = {1,-1,0,0}, dc[4] = {0,0,1,-1};
        for (int k = 0; k < 4; ++k) {
            int nr = r + dr[k], nc = c + dc[k];
            if (nr >= 0 && nr < m && nc >= 0 && nc < n && mat[nr][nc] > mat[r][c]) {
                best = max(best, 1 + dfs(mat, memo, nr, nc));
            }
        }
        return memo[r][c] = best;
    }
    int longestIncreasingPath(vector<vector<int>>& matrix) {
        int m = static_cast<int>(matrix.size()), n = static_cast<int>(matrix[0].size()), ans = 0;
        vector<vector<int>> memo(m, vector<int>(n, 0));
        for (int r = 0; r < m; ++r)
            for (int c = 0; c < n; ++c)
                ans = max(ans, dfs(matrix, memo, r, c));
        return ans;
    }
};

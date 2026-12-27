class Solution {
public:
    int dfs(vector<vector<int>>& g, int r, int c, int rem) {
        if (r < 0 || r >= static_cast<int>(g.size()) || c < 0 || c >= static_cast<int>(g[0].size()) || g[r][c] == -1) return 0;
        if (g[r][c] == 2) return rem == 0 ? 1 : 0;
        int orig = g[r][c];
        g[r][c] = -1;
        int nr = rem - (orig == 0 ? 1 : 0);
        int ans = dfs(g, r+1, c, nr) + dfs(g, r-1, c, nr) + dfs(g, r, c+1, nr) + dfs(g, r, c-1, nr);
        g[r][c] = orig;
        return ans;
    }
    int uniquePathsIII(vector<vector<int>>& grid) {
        int sr = 0, sc = 0, empty = 0;
        for (int r = 0; r < static_cast<int>(grid.size()); ++r)
            for (int c = 0; c < static_cast<int>(grid[0].size()); ++c) {
                if (grid[r][c] == 1) { sr = r; sc = c; }
                else if (grid[r][c] == 0) ++empty;
            }
        return dfs(grid, sr, sc, empty);
    }
};

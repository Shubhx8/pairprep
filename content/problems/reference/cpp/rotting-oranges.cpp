class Solution {
public:
    int orangesRotting(vector<vector<int>>& grid) {
        int m = static_cast<int>(grid.size()), n = static_cast<int>(grid[0].size()), fresh = 0, mins = 0;
        struct Item { int r; int c; int t; };
        queue<Item> q;
        for (int r = 0; r < m; ++r)
            for (int c = 0; c < n; ++c) {
                if (grid[r][c] == 2) q.push({r, c, 0});
                else if (grid[r][c] == 1) ++fresh;
            }
        int dr[4] = {1,-1,0,0}, dc[4] = {0,0,1,-1};
        while (!q.empty()) {
            auto [r, c, t] = q.front(); q.pop(); mins = t;
            for (int k = 0; k < 4; ++k) {
                int nr = r + dr[k], nc = c + dc[k];
                if (nr >= 0 && nr < m && nc >= 0 && nc < n && grid[nr][nc] == 1) {
                    grid[nr][nc] = 2; --fresh; q.push({nr, nc, t + 1});
                }
            }
        }
        return fresh == 0 ? mins : -1;
    }
};

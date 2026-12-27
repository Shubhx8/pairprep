class Solution {
public:
    int numIslands(vector<vector<char>>& grid) {
        int m = static_cast<int>(grid.size()), n = static_cast<int>(grid[0].size()), count = 0;
        int dr[4] = {1,-1,0,0}, dc[4] = {0,0,1,-1};
        for (int r = 0; r < m; ++r) {
            for (int c = 0; c < n; ++c) {
                if (grid[r][c] == '1') {
                    ++count;
                    queue<pair<int, int>> q; q.push({r, c}); grid[r][c] = '0';
                    while (!q.empty()) {
                        auto [cr, cc] = q.front(); q.pop();
                        for (int k = 0; k < 4; ++k) {
                            int nr = cr + dr[k], nc = cc + dc[k];
                            if (nr >= 0 && nr < m && nc >= 0 && nc < n && grid[nr][nc] == '1') {
                                grid[nr][nc] = '0'; q.push({nr, nc});
                            }
                        }
                    }
                }
            }
        }
        return count;
    }
};

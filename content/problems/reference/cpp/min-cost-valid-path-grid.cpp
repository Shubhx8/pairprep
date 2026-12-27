class Solution {
public:
    int minCost(vector<vector<int>>& grid) {
        int m = static_cast<int>(grid.size()), n = static_cast<int>(grid[0].size());
        int dr[4] = {0,0,1,-1}, dc[4] = {1,-1,0,0};
        vector<vector<int>> dist(m, vector<int>(n, 1e9));
        dist[0][0] = 0;
        deque<pair<int, int>> dq; dq.push_back({0, 0});
        while (!dq.empty()) {
            auto [r, c] = dq.front(); dq.pop_front();
            if (r == m - 1 && c == n - 1) return dist[r][c];
            for (int k = 0; k < 4; ++k) {
                int nr = r + dr[k], nc = c + dc[k];
                if (nr >= 0 && nr < m && nc >= 0 && nc < n) {
                    int w = (grid[r][c] == k + 1) ? 0 : 1;
                    if (dist[r][c] + w < dist[nr][nc]) {
                        dist[nr][nc] = dist[r][c] + w;
                        if (w == 0) dq.push_front({nr, nc});
                        else dq.push_back({nr, nc});
                    }
                }
            }
        }
        return dist[m - 1][n - 1];
    }
};

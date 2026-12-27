class Solution {
public:
    vector<vector<int>> pacificAtlantic(vector<vector<int>>& heights) {
        int m = static_cast<int>(heights.size()), n = static_cast<int>(heights[0].size());
        int dr[4] = {1,-1,0,0}, dc[4] = {0,0,1,-1};
        auto bfs = [&](vector<pair<int, int>> starts) {
            vector<vector<bool>> vis(m, vector<bool>(n, false));
            queue<pair<int, int>> q;
            for (auto p : starts) if (!vis[p.first][p.second]) { vis[p.first][p.second] = true; q.push(p); }
            while (!q.empty()) {
                auto [r, c] = q.front(); q.pop();
                for (int k = 0; k < 4; ++k) {
                    int nr = r + dr[k], nc = c + dc[k];
                    if (nr >= 0 && nr < m && nc >= 0 && nc < n && !vis[nr][nc] && heights[nr][nc] >= heights[r][c]) {
                        vis[nr][nc] = true; q.push({nr, nc});
                    }
                }
            }
            return vis;
        };
        vector<pair<int, int>> pStarts, aStarts;
        for (int c = 0; c < n; ++c) { pStarts.push_back({0, c}); aStarts.push_back({m-1, c}); }
        for (int r = 0; r < m; ++r) { pStarts.push_back({r, 0}); aStarts.push_back({r, n-1}); }
        auto pac = bfs(pStarts);
        auto atl = bfs(aStarts);
        vector<vector<int>> out;
        for (int r = 0; r < m; ++r)
            for (int c = 0; c < n; ++c)
                if (pac[r][c] && atl[r][c]) out.push_back({r, c});
        return out;
    }
};

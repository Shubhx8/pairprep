class Solution {
public:
    int swimInWater(vector<vector<int>>& grid) {
        int n = static_cast<int>(grid.size());
        vector<vector<bool>> vis(n, vector<bool>(n, false));
        struct Node { int e; int r; int c; };
        auto cmp = [](const Node& a, const Node& b) { return a.e > b.e; };
        priority_queue<Node, vector<Node>, decltype(cmp)> pq(cmp);
        pq.push({grid[0][0], 0, 0}); vis[0][0] = true;
        int ans = 0, dr[4] = {1,-1,0,0}, dc[4] = {0,0,1,-1};
        while (!pq.empty()) {
            auto [e, r, c] = pq.top(); pq.pop();
            ans = max(ans, e);
            if (r == n - 1 && c == n - 1) return ans;
            for (int k = 0; k < 4; ++k) {
                int nr = r + dr[k], nc = c + dc[k];
                if (nr >= 0 && nr < n && nc >= 0 && nc < n && !vis[nr][nc]) {
                    vis[nr][nc] = true; pq.push({grid[nr][nc], nr, nc});
                }
            }
        }
        return ans;
    }
};

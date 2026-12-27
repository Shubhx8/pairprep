class Solution {
public:
    vector<vector<int>> floodFill(vector<vector<int>>& image, int sr, int sc, int color) {
        int orig = image[sr][sc];
        if (orig == color) return image;
        int m = static_cast<int>(image.size()), n = static_cast<int>(image[0].size());
        queue<pair<int, int>> q;
        q.push({sr, sc}); image[sr][sc] = color;
        int dr[4] = {1,-1,0,0}, dc[4] = {0,0,1,-1};
        while (!q.empty()) {
            auto [r, c] = q.front(); q.pop();
            for (int k = 0; k < 4; ++k) {
                int nr = r + dr[k], nc = c + dc[k];
                if (nr >= 0 && nr < m && nc >= 0 && nc < n && image[nr][nc] == orig) {
                    image[nr][nc] = color; q.push({nr, nc});
                }
            }
        }
        return image;
    }
};

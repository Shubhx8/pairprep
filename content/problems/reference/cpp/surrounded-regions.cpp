class Solution {
public:
    void solve(vector<vector<char>>& board) {
        int m = static_cast<int>(board.size()), n = static_cast<int>(board[0].size());
        queue<pair<int, int>> q;
        auto push = [&](int r, int c) { if (board[r][c] == 'O') { board[r][c] = 'S'; q.push({r, c}); } };
        for (int r = 0; r < m; ++r) { push(r, 0); push(r, n - 1); }
        for (int c = 0; c < n; ++c) { push(0, c); push(m - 1, c); }
        int dr[4] = {1,-1,0,0}, dc[4] = {0,0,1,-1};
        while (!q.empty()) {
            auto [r, c] = q.front(); q.pop();
            for (int k = 0; k < 4; ++k) {
                int nr = r + dr[k], nc = c + dc[k];
                if (nr >= 0 && nr < m && nc >= 0 && nc < n && board[nr][nc] == 'O') {
                    board[nr][nc] = 'S'; q.push({nr, nc});
                }
            }
        }
        for (int r = 0; r < m; ++r)
            for (int c = 0; c < n; ++c)
                board[r][c] = (board[r][c] == 'S') ? 'O' : 'X';
    }
};

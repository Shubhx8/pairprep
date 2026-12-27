class Solution:
    def solve(self, board: List[List[str]]) -> None:
        m, n = len(board), len(board[0])
        q = collections.deque()
        for r in range(m):
            for c in (0, n - 1):
                if board[r][c] == 'O':
                    board[r][c] = 'S'; q.append((r, c))
        for c in range(n):
            for r in (0, m - 1):
                if board[r][c] == 'O':
                    board[r][c] = 'S'; q.append((r, c))
        while q:
            r, c = q.popleft()
            for dr, dc in ((1,0),(-1,0),(0,1),(0,-1)):
                nr, nc = r + dr, c + dc
                if 0 <= nr < m and 0 <= nc < n and board[nr][nc] == 'O':
                    board[nr][nc] = 'S'; q.append((nr, nc))
        for r in range(m):
            for c in range(n):
                board[r][c] = 'O' if board[r][c] == 'S' else 'X'

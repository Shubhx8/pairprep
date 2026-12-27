// eslint-disable-next-line @typescript-eslint/no-unused-vars
var solve = function (board) {
  const m = board.length,
    n = board[0].length;
  const q = [];
  const push = (r, c) => {
    if (board[r][c] === "O") {
      board[r][c] = "S";
      q.push([r, c]);
    }
  };
  for (let r = 0; r < m; r++) {
    push(r, 0);
    push(r, n - 1);
  }
  for (let c = 0; c < n; c++) {
    push(0, c);
    push(m - 1, c);
  }
  let head = 0;
  while (head < q.length) {
    const [r, c] = q[head++];
    for (const [dr, dc] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nr = r + dr,
        nc = c + dc;
      if (nr >= 0 && nr < m && nc >= 0 && nc < n && board[nr][nc] === "O") {
        board[nr][nc] = "S";
        q.push([nr, nc]);
      }
    }
  }
  for (let r = 0; r < m; r++)
    for (let c = 0; c < n; c++) board[r][c] = board[r][c] === "S" ? "O" : "X";
};

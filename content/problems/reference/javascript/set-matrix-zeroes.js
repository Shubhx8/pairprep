// eslint-disable-next-line @typescript-eslint/no-unused-vars
var setZeroes = function (mat) {
  const m = mat.length,
    n = mat[0].length;
  let fr = false,
    fc = false;
  for (let c = 0; c < n; c++) if (mat[0][c] === 0) fr = true;
  for (let r = 0; r < m; r++) if (mat[r][0] === 0) fc = true;
  for (let r = 1; r < m; r++)
    for (let c = 1; c < n; c++)
      if (mat[r][c] === 0) {
        mat[r][0] = 0;
        mat[0][c] = 0;
      }
  for (let r = 1; r < m; r++)
    for (let c = 1; c < n; c++) if (mat[r][0] === 0 || mat[0][c] === 0) mat[r][c] = 0;
  if (fr) for (let c = 0; c < n; c++) mat[0][c] = 0;
  if (fc) for (let r = 0; r < m; r++) mat[r][0] = 0;
};

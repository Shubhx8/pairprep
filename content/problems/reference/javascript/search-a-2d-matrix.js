// eslint-disable-next-line @typescript-eslint/no-unused-vars
var searchMatrix = function (matrix, target) {
  const m = matrix.length,
    n = matrix[0].length;
  let l = 0,
    r = m * n - 1;
  while (l <= r) {
    const mid = l + ((r - l) >> 1);
    const v = matrix[(mid / n) | 0][mid % n];
    if (v === target) return true;
    if (v < target) l = mid + 1;
    else r = mid - 1;
  }
  return false;
};

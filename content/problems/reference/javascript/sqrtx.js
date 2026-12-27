// eslint-disable-next-line @typescript-eslint/no-unused-vars
var mySqrt = function (x) {
  if (x < 2) return x;
  let lo = 1,
    hi = Math.floor(x / 2);
  while (lo <= hi) {
    const m = Math.floor((lo + hi) / 2);
    const sq = m * m;
    if (sq === x) return m;
    if (sq < x) lo = m + 1;
    else hi = m - 1;
  }
  return hi;
};

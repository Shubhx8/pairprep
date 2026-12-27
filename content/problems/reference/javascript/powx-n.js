// eslint-disable-next-line @typescript-eslint/no-unused-vars
var myPow = function (x, n) {
  let e = n;
  if (e < 0) {
    x = 1 / x;
    e = -e;
  }
  let res = 1;
  while (e > 0) {
    if (e % 2 === 1) res *= x;
    x *= x;
    e = Math.floor(e / 2);
  }
  return res;
};

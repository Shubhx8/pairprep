// eslint-disable-next-line @typescript-eslint/no-unused-vars
var hammingWeight = function (n) {
  let cnt = 0,
    u = n >>> 0;
  while (u) {
    u &= u - 1;
    cnt++;
  }
  return cnt;
};

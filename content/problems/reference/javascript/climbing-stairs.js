// eslint-disable-next-line @typescript-eslint/no-unused-vars
var climbStairs = function (n) {
  let a = 1,
    b = 1;
  for (let i = 1; i < n; i++) {
    const c = a + b;
    a = b;
    b = c;
  }
  return b;
};

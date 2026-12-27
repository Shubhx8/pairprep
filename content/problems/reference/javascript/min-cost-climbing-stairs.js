// eslint-disable-next-line @typescript-eslint/no-unused-vars
var minCostClimbingStairs = function (cost) {
  let a = 0,
    b = 0;
  for (const c of cost) {
    const next = Math.min(a, b) + c;
    a = b;
    b = next;
  }
  return Math.min(a, b);
};

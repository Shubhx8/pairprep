// eslint-disable-next-line @typescript-eslint/no-unused-vars
var findTargetSumWays = function (nums, target) {
  let total = 0;
  for (const x of nums) total += x;
  if (Math.abs(target) > total || (total + target) & 1) return 0;
  const s = (total + target) >> 1;
  const dp = new Int32Array(s + 1);
  dp[0] = 1;
  for (const x of nums) for (let v = s; v >= x; v--) dp[v] += dp[v - x];
  return dp[s];
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
var canPartition = function (nums) {
  let total = 0;
  for (const x of nums) total += x;
  if (total & 1) return false;
  const target = total >> 1;
  const dp = new Uint8Array(target + 1);
  dp[0] = 1;
  for (const x of nums) {
    for (let s = target; s >= x; s--) if (dp[s - x]) dp[s] = 1;
  }
  return dp[target] === 1;
};

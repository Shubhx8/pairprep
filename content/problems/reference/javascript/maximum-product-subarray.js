// eslint-disable-next-line @typescript-eslint/no-unused-vars
var maxProduct = function (nums) {
  let best = nums[0],
    curMin = nums[0],
    curMax = nums[0];
  for (let i = 1; i < nums.length; i++) {
    const x = nums[i];
    if (x < 0) {
      const t = curMin;
      curMin = curMax;
      curMax = t;
    }
    curMax = Math.max(x, curMax * x);
    curMin = Math.min(x, curMin * x);
    if (curMax > best) best = curMax;
  }
  return best;
};

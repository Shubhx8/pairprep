// eslint-disable-next-line @typescript-eslint/no-unused-vars
var maxSubArray = function (nums) {
  let best = nums[0],
    cur = nums[0];
  for (let i = 1; i < nums.length; i++) {
    cur = cur < 0 ? nums[i] : cur + nums[i];
    if (cur > best) best = cur;
  }
  return best;
};

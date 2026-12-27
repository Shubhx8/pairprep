// eslint-disable-next-line @typescript-eslint/no-unused-vars
var sortColors = function (nums) {
  let lo = 0,
    mid = 0,
    hi = nums.length - 1;
  while (mid <= hi) {
    if (nums[mid] === 0) {
      const t = nums[lo];
      nums[lo] = nums[mid];
      nums[mid] = t;
      lo++;
      mid++;
    } else if (nums[mid] === 1) {
      mid++;
    } else {
      const t = nums[mid];
      nums[mid] = nums[hi];
      nums[hi] = t;
      hi--;
    }
  }
};

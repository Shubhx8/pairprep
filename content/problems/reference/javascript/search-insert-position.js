// eslint-disable-next-line @typescript-eslint/no-unused-vars
var searchInsert = function (nums, target) {
  let l = 0,
    r = nums.length;
  while (l < r) {
    const m = l + ((r - l) >> 1);
    if (nums[m] < target) l = m + 1;
    else r = m;
  }
  return l;
};

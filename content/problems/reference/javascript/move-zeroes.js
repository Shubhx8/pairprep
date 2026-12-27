// eslint-disable-next-line @typescript-eslint/no-unused-vars
var moveZeroes = function (nums) {
  let w = 0;
  for (let r = 0; r < nums.length; r++) {
    if (nums[r] !== 0) {
      const tmp = nums[w];
      nums[w] = nums[r];
      nums[r] = tmp;
      w++;
    }
  }
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
var permute = function (nums) {
  const out = [];
  const dfs = (i) => {
    if (i === nums.length) {
      out.push(nums.slice());
      return;
    }
    for (let j = i; j < nums.length; j++) {
      [nums[i], nums[j]] = [nums[j], nums[i]];
      dfs(i + 1);
      [nums[i], nums[j]] = [nums[j], nums[i]];
    }
  };
  dfs(0);
  return out;
};

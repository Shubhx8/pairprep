// eslint-disable-next-line @typescript-eslint/no-unused-vars
var subsetsWithDup = function (nums) {
  nums.sort((a, b) => a - b);
  const out = [],
    path = [];
  const dfs = (start) => {
    out.push(path.slice());
    for (let i = start; i < nums.length; i++) {
      if (i > start && nums[i] === nums[i - 1]) continue;
      path.push(nums[i]);
      dfs(i + 1);
      path.pop();
    }
  };
  dfs(0);
  return out;
};

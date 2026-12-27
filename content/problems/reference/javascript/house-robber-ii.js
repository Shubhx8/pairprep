// eslint-disable-next-line @typescript-eslint/no-unused-vars
var rob = function (nums) {
  if (nums.length === 1) return nums[0];
  const line = (l, r) => {
    let p2 = 0,
      p1 = 0;
    for (let i = l; i < r; i++) {
      const c = Math.max(p1, p2 + nums[i]);
      p2 = p1;
      p1 = c;
    }
    return p1;
  };
  return Math.max(line(0, nums.length - 1), line(1, nums.length));
};

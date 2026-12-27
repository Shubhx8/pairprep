// eslint-disable-next-line @typescript-eslint/no-unused-vars
var lengthOfLIS = function (nums) {
  const tails = [];
  for (const x of nums) {
    let l = 0,
      r = tails.length;
    while (l < r) {
      const m = (l + r) >> 1;
      if (tails[m] < x) l = m + 1;
      else r = m;
    }
    if (l === tails.length) tails.push(x);
    else tails[l] = x;
  }
  return tails.length;
};

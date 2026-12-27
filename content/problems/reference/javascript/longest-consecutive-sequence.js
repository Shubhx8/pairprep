// eslint-disable-next-line @typescript-eslint/no-unused-vars
var longestConsecutive = function (nums) {
  const s = new Set(nums);
  let best = 0;
  for (const x of s) {
    if (!s.has(x - 1)) {
      let cur = x;
      while (s.has(cur)) cur++;
      if (cur - x > best) best = cur - x;
    }
  }
  return best;
};

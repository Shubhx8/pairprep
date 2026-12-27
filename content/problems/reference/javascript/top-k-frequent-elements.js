// eslint-disable-next-line @typescript-eslint/no-unused-vars
var topKFrequent = function (nums, k) {
  const freq = new Map();
  for (const x of nums) freq.set(x, (freq.get(x) || 0) + 1);
  const buckets = Array.from({ length: nums.length + 1 }, () => []);
  for (const [val, cnt] of freq.entries()) buckets[cnt].push(val);
  const out = [];
  for (let cnt = nums.length; cnt >= 1 && out.length < k; cnt--) {
    for (const val of buckets[cnt]) {
      out.push(val);
      if (out.length === k) return out;
    }
  }
  return out;
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
var subarraySum = function (nums, k) {
  const counts = new Map([[0, 1]]);
  let prefix = 0,
    ans = 0;
  for (const x of nums) {
    prefix += x;
    ans += counts.get(prefix - k) || 0;
    counts.set(prefix, (counts.get(prefix) || 0) + 1);
  }
  return ans;
};

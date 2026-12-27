// eslint-disable-next-line @typescript-eslint/no-unused-vars
var productExceptSelf = function (nums) {
  const n = nums.length;
  const out = new Array(n).fill(1);
  let prefix = 1;
  for (let i = 0; i < n; i++) {
    out[i] = prefix;
    prefix = (prefix * nums[i]) | 0;
  }
  let suffix = 1;
  for (let i = n - 1; i >= 0; i--) {
    out[i] = (out[i] * suffix) | 0;
    suffix = (suffix * nums[i]) | 0;
  }
  return out;
};

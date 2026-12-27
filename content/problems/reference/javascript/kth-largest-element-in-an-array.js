// eslint-disable-next-line @typescript-eslint/no-unused-vars
var findKthLargest = function (nums, k) {
  return nums.slice().sort((a, b) => b - a)[k - 1];
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
var majorityElement = function (nums) {
  let cand = 0,
    count = 0;
  for (const x of nums) {
    if (count === 0) cand = x;
    count += x === cand ? 1 : -1;
  }
  return cand;
};

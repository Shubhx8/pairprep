// eslint-disable-next-line @typescript-eslint/no-unused-vars
var singleNumber = function (nums) {
  let acc = 0;
  for (const x of nums) acc ^= x;
  return acc;
};

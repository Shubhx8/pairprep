// eslint-disable-next-line @typescript-eslint/no-unused-vars
var rob = function (nums) {
  let p2 = 0,
    p1 = 0;
  for (const x of nums) {
    const cur = Math.max(p1, p2 + x);
    p2 = p1;
    p1 = cur;
  }
  return p1;
};

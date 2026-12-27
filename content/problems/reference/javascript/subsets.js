// eslint-disable-next-line @typescript-eslint/no-unused-vars
var subsets = function (nums) {
  const out = [[]];
  for (const x of nums) {
    const sz = out.length;
    for (let i = 0; i < sz; i++) out.push([...out[i], x]);
  }
  return out;
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
var checkValidString = function (s) {
  let lo = 0,
    hi = 0;
  for (const ch of s) {
    if (ch === "(") {
      lo++;
      hi++;
    } else if (ch === ")") {
      lo--;
      hi--;
    } else {
      lo--;
      hi++;
    }
    if (hi < 0) return false;
    if (lo < 0) lo = 0;
  }
  return lo === 0;
};

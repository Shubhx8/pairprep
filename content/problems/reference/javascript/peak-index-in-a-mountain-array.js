// eslint-disable-next-line @typescript-eslint/no-unused-vars
var peakIndexInMountainArray = function (arr) {
  let l = 0,
    r = arr.length - 1;
  while (l < r) {
    const m = l + ((r - l) >> 1);
    if (arr[m] < arr[m + 1]) l = m + 1;
    else r = m;
  }
  return l;
};

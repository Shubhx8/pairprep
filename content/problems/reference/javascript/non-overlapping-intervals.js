// eslint-disable-next-line @typescript-eslint/no-unused-vars
var eraseOverlapIntervals = function (intervals) {
  intervals.sort((a, b) => a[1] - b[1]);
  let removed = 0,
    prevEnd = intervals[0][1];
  for (let i = 1; i < intervals.length; i++) {
    if (intervals[i][0] < prevEnd) removed++;
    else prevEnd = intervals[i][1];
  }
  return removed;
};

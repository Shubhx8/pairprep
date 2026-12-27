// eslint-disable-next-line @typescript-eslint/no-unused-vars
var merge = function (intervals) {
  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [[intervals[0][0], intervals[0][1]]];
  for (let i = 1; i < intervals.length; i++) {
    const last = out[out.length - 1];
    if (intervals[i][0] <= last[1]) {
      if (intervals[i][1] > last[1]) last[1] = intervals[i][1];
    } else out.push([intervals[i][0], intervals[i][1]]);
  }
  return out;
};

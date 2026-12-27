// eslint-disable-next-line @typescript-eslint/no-unused-vars
var insert = function (intervals, newInterval) {
  const out = [];
  let i = 0,
    n = intervals.length;
  let [ns, ne] = newInterval;
  while (i < n && intervals[i][1] < ns) out.push(intervals[i++]);
  while (i < n && intervals[i][0] <= ne) {
    if (intervals[i][0] < ns) ns = intervals[i][0];
    if (intervals[i][1] > ne) ne = intervals[i][1];
    i++;
  }
  out.push([ns, ne]);
  while (i < n) out.push(intervals[i++]);
  return out;
};

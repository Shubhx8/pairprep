// eslint-disable-next-line @typescript-eslint/no-unused-vars
var canAttendMeetings = function (intervals) {
  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (let i = 1; i < intervals.length; i++)
    if (intervals[i][0] < intervals[i - 1][1]) return false;
  return true;
};

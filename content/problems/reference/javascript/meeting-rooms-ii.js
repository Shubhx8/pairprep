// eslint-disable-next-line @typescript-eslint/no-unused-vars
var minMeetingRooms = function (intervals) {
  const s = intervals.map((iv) => iv[0]).sort((a, b) => a - b);
  const e = intervals.map((iv) => iv[1]).sort((a, b) => a - b);
  let used = 0,
    best = 0,
    j = 0;
  for (let i = 0; i < s.length; i++) {
    while (j < e.length && e[j] <= s[i]) {
      used--;
      j++;
    }
    if (++used > best) best = used;
  }
  return best;
};

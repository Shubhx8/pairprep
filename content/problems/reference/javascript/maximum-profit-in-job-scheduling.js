// eslint-disable-next-line @typescript-eslint/no-unused-vars
var jobScheduling = function (startTime, endTime, profit) {
  const n = startTime.length;
  const jobs = new Array(n);
  for (let i = 0; i < n; i++) jobs[i] = [endTime[i], startTime[i], profit[i]];
  jobs.sort((a, b) => a[0] - b[0]);
  const ends = [0],
    dp = [0];
  for (const [e, s, p] of jobs) {
    let l = 0,
      r = ends.length;
    while (l < r) {
      const m = (l + r) >> 1;
      if (ends[m] <= s) l = m + 1;
      else r = m;
    }
    const best = Math.max(dp[dp.length - 1], dp[l - 1] + p);
    ends.push(e);
    dp.push(best);
  }
  return dp[dp.length - 1];
};

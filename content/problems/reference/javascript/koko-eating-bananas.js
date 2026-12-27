// eslint-disable-next-line @typescript-eslint/no-unused-vars
var minEatingSpeed = function (piles, h) {
  let lo = 1,
    hi = 1;
  for (const p of piles) if (p > hi) hi = p;
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    let hours = 0;
    for (const p of piles) hours += Math.ceil(p / mid);
    if (hours <= h) hi = mid;
    else lo = mid + 1;
  }
  return lo;
};

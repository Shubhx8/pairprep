// eslint-disable-next-line @typescript-eslint/no-unused-vars
var canCross = function (stones) {
  const dp = new Map();
  for (const s of stones) dp.set(s, new Set());
  dp.get(0).add(0);
  for (const s of stones) {
    for (const k of dp.get(s)) {
      for (let step = k - 1; step <= k + 1; step++) {
        if (step > 0 && dp.has(s + step)) dp.get(s + step).add(step);
      }
    }
  }
  return dp.get(stones[stones.length - 1]).size > 0;
};

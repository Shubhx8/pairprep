// eslint-disable-next-line @typescript-eslint/no-unused-vars
var maxProfit = function (prices) {
  let minP = prices[0],
    best = 0;
  for (const p of prices) {
    if (p < minP) minP = p;
    else if (p - minP > best) best = p - minP;
  }
  return best;
};

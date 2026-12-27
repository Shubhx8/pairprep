// eslint-disable-next-line @typescript-eslint/no-unused-vars
var isNStraightHand = function (hand, groupSize) {
  if (hand.length % groupSize !== 0) return false;
  const cnt = new Map();
  for (const x of hand) cnt.set(x, (cnt.get(x) || 0) + 1);
  const keys = Array.from(cnt.keys()).sort((a, b) => a - b);
  for (const x of keys) {
    const c = cnt.get(x);
    if (c > 0) {
      for (let i = 0; i < groupSize; i++) {
        const v = x + i;
        if ((cnt.get(v) || 0) < c) return false;
        cnt.set(v, cnt.get(v) - c);
      }
    }
  }
  return true;
};

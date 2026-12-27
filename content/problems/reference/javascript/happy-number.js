// eslint-disable-next-line @typescript-eslint/no-unused-vars
var isHappy = function (n) {
  const nxt = (x) => {
    let s = 0;
    while (x > 0) {
      const d = x % 10;
      s += d * d;
      x = (x / 10) | 0;
    }
    return s;
  };
  let slow = n,
    fast = nxt(n);
  while (fast !== 1 && slow !== fast) {
    slow = nxt(slow);
    fast = nxt(nxt(fast));
  }
  return fast === 1;
};

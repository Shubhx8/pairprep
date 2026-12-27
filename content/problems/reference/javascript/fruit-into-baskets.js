// eslint-disable-next-line @typescript-eslint/no-unused-vars
var totalFruit = function (fruits) {
  const cnt = new Map();
  let l = 0,
    best = 0;
  for (let r = 0; r < fruits.length; r++) {
    const f = fruits[r];
    cnt.set(f, (cnt.get(f) || 0) + 1);
    while (cnt.size > 2) {
      const lf = fruits[l++];
      const next = cnt.get(lf) - 1;
      if (next === 0) cnt.delete(lf);
      else cnt.set(lf, next);
    }
    if (r - l + 1 > best) best = r - l + 1;
  }
  return best;
};

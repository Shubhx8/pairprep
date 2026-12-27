// eslint-disable-next-line @typescript-eslint/no-unused-vars
var maxArea = function (height) {
  let l = 0,
    r = height.length - 1,
    best = 0;
  while (l < r) {
    const h = height[l] < height[r] ? height[l] : height[r];
    const area = h * (r - l);
    if (area > best) best = area;
    if (height[l] < height[r]) l++;
    else r--;
  }
  return best;
};

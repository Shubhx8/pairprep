// eslint-disable-next-line @typescript-eslint/no-unused-vars
var largestRectangleArea = function (heights) {
  const st = [];
  let best = 0;
  const n = heights.length;
  for (let i = 0; i <= n; i++) {
    const cur = i < n ? heights[i] : 0;
    while (st.length && heights[st[st.length - 1]] > cur) {
      const h = heights[st.pop()];
      const w = st.length === 0 ? i : i - st[st.length - 1] - 1;
      const area = h * w;
      if (area > best) best = area;
    }
    st.push(i);
  }
  return best;
};

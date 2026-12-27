// eslint-disable-next-line @typescript-eslint/no-unused-vars
var dailyTemperatures = function (temperatures) {
  const n = temperatures.length;
  const ans = new Array(n).fill(0);
  const st = [];
  for (let i = 0; i < n; i++) {
    while (st.length && temperatures[st[st.length - 1]] < temperatures[i]) {
      const prev = st.pop();
      ans[prev] = i - prev;
    }
    st.push(i);
  }
  return ans;
};

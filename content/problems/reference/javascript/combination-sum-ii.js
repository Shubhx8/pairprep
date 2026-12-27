// eslint-disable-next-line @typescript-eslint/no-unused-vars
var combinationSum2 = function (candidates, target) {
  candidates.sort((a, b) => a - b);
  const out = [],
    path = [];
  const dfs = (start, rem) => {
    if (rem === 0) {
      out.push(path.slice());
      return;
    }
    for (let i = start; i < candidates.length; i++) {
      if (i > start && candidates[i] === candidates[i - 1]) continue;
      if (candidates[i] > rem) break;
      path.push(candidates[i]);
      dfs(i + 1, rem - candidates[i]);
      path.pop();
    }
  };
  dfs(0, target);
  return out;
};

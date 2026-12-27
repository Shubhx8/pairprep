// eslint-disable-next-line @typescript-eslint/no-unused-vars
var partition = function (s) {
  const out = [],
    path = [];
  const isPal = (l, r) => {
    while (l < r) if (s[l++] !== s[r--]) return false;
    return true;
  };
  const dfs = (i) => {
    if (i === s.length) {
      out.push(path.slice());
      return;
    }
    for (let j = i; j < s.length; j++) {
      if (isPal(i, j)) {
        path.push(s.slice(i, j + 1));
        dfs(j + 1);
        path.pop();
      }
    }
  };
  dfs(0);
  return out;
};

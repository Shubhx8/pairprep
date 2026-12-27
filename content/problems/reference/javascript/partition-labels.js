// eslint-disable-next-line @typescript-eslint/no-unused-vars
var partitionLabels = function (s) {
  const last = new Int32Array(26);
  for (let i = 0; i < s.length; i++) last[s.charCodeAt(i) - 97] = i;
  const out = [];
  let start = 0,
    end = 0;
  for (let i = 0; i < s.length; i++) {
    if (last[s.charCodeAt(i) - 97] > end) end = last[s.charCodeAt(i) - 97];
    if (i === end) {
      out.push(end - start + 1);
      start = i + 1;
    }
  }
  return out;
};

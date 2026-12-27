// eslint-disable-next-line @typescript-eslint/no-unused-vars
var isValid = function (s) {
  const stack = [];
  const pairs = { ")": "(", "]": "[", "}": "{" };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch in pairs) {
      if (stack.length === 0 || stack.pop() !== pairs[ch]) return false;
    } else {
      stack.push(ch);
    }
  }
  return stack.length === 0;
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
var isPalindrome = function (s) {
  const isAlnum = (c) =>
    (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  const toLow = (c) => (c >= 65 && c <= 90 ? c + 32 : c);
  let l = 0,
    r = s.length - 1;
  while (l < r) {
    while (l < r && !isAlnum(s.charCodeAt(l))) l++;
    while (l < r && !isAlnum(s.charCodeAt(r))) r--;
    if (toLow(s.charCodeAt(l)) !== toLow(s.charCodeAt(r))) return false;
    l++;
    r--;
  }
  return true;
};

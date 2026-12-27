// eslint-disable-next-line @typescript-eslint/no-unused-vars
var groupAnagrams = function (strs) {
  const groups = new Map();
  for (const s of strs) {
    const cnt = new Int32Array(26);
    for (let i = 0; i < s.length; i++) cnt[s.charCodeAt(i) - 97]++;
    const key = cnt.join("#");
    let bucket = groups.get(key);
    if (!bucket) {
      bucket = [];
      groups.set(key, bucket);
    }
    bucket.push(s);
  }
  return Array.from(groups.values());
};

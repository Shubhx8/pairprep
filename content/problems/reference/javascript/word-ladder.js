// eslint-disable-next-line @typescript-eslint/no-unused-vars
var ladderLength = function (beginWord, endWord, wordList) {
  const ws = new Set(wordList);
  if (!ws.has(endWord)) return 0;
  ws.delete(beginWord);
  const q = [[beginWord, 1]];
  let head = 0;
  while (head < q.length) {
    const [word, dist] = q[head++];
    if (word === endWord) return dist;
    for (let i = 0; i < word.length; i++) {
      const pre = word.slice(0, i),
        suf = word.slice(i + 1);
      for (let k = 97; k <= 122; k++) {
        const nxt = pre + String.fromCharCode(k) + suf;
        if (ws.has(nxt)) {
          ws.delete(nxt);
          q.push([nxt, dist + 1]);
        }
      }
    }
  }
  return 0;
};

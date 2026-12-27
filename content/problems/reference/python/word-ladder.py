class Solution:
    def ladderLength(self, beginWord: str, endWord: str, wordList: List[str]) -> int:
        word_set = set(wordList)
        if endWord not in word_set:
            return 0
        word_set.discard(beginWord)
        q = collections.deque([(beginWord, 1)])
        while q:
            word, dist = q.popleft()
            if word == endWord:
                return dist
            for i in range(len(word)):
                pre, suf = word[:i], word[i+1:]
                for c in 'abcdefghijklmnopqrstuvwxyz':
                    nxt = pre + c + suf
                    if nxt in word_set:
                        word_set.remove(nxt)
                        q.append((nxt, dist + 1))
        return 0

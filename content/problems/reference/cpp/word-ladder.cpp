class Solution {
public:
    int ladderLength(string& beginWord, string& endWord, vector<string>& wordList) {
        unordered_set<string> ws(wordList.begin(), wordList.end());
        if (!ws.count(endWord)) return 0;
        ws.erase(beginWord);
        queue<pair<string, int>> q;
        q.push({beginWord, 1});
        while (!q.empty()) {
            auto [word, dist] = q.front(); q.pop();
            if (word == endWord) return dist;
            for (size_t i = 0; i < word.size(); ++i) {
                char orig = word[i];
                for (char c = 'a'; c <= 'z'; ++c) {
                    if (c == orig) continue;
                    word[i] = c;
                    auto it = ws.find(word);
                    if (it != ws.end()) { ws.erase(it); q.push({word, dist + 1}); }
                }
                word[i] = orig;
            }
        }
        return 0;
    }
};

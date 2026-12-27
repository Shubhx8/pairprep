class Solution {
public:
    vector<vector<string>> groupAnagrams(vector<string>& strs) {
        unordered_map<string, vector<string>> groups;
        for (const string& s : strs) {
            int cnt[26] = {0};
            for (char c : s) cnt[c - 'a']++;
            string key;
            key.reserve(52);
            for (int i = 0; i < 26; ++i) {
                key += ::std::to_string(cnt[i]);
                key.push_back('#');
            }
            groups[key].push_back(s);
        }
        vector<vector<string>> out;
        out.reserve(groups.size());
        for (auto& kv : groups) out.push_back(move(kv.second));
        return out;
    }
};

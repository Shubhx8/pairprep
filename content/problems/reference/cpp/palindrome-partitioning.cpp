class Solution {
public:
    bool isPal(const string& s, int l, int r) {
        while (l < r) if (s[l++] != s[r--]) return false;
        return true;
    }
    void dfs(const string& s, int i, vector<string>& path, vector<vector<string>>& out) {
        if (i == static_cast<int>(s.size())) { out.push_back(path); return; }
        for (int j = i; j < static_cast<int>(s.size()); ++j) {
            if (isPal(s, i, j)) {
                path.push_back(s.substr(i, j - i + 1));
                dfs(s, j + 1, path, out);
                path.pop_back();
            }
        }
    }
    vector<vector<string>> partition(string& s) {
        vector<vector<string>> out; vector<string> path;
        dfs(s, 0, path, out);
        return out;
    }
};

class Solution {
public:
    void dfs(vector<int>& c, int start, int rem, vector<int>& path, vector<vector<int>>& out) {
        if (rem == 0) { out.push_back(path); return; }
        for (int i = start; i < static_cast<int>(c.size()); ++i) {
            if (i > start && c[i] == c[i - 1]) continue;
            if (c[i] > rem) break;
            path.push_back(c[i]);
            dfs(c, i + 1, rem - c[i], path, out);
            path.pop_back();
        }
    }
    vector<vector<int>> combinationSum2(vector<int>& candidates, int target) {
        sort(candidates.begin(), candidates.end());
        vector<vector<int>> out; vector<int> path;
        dfs(candidates, 0, target, path, out);
        return out;
    }
};

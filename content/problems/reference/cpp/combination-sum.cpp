class Solution {
public:
    void dfs(vector<int>& cands, int start, int rem, vector<int>& path, vector<vector<int>>& out) {
        if (rem == 0) { out.push_back(path); return; }
        for (int i = start; i < static_cast<int>(cands.size()); ++i) {
            if (cands[i] > rem) break;
            path.push_back(cands[i]);
            dfs(cands, i, rem - cands[i], path, out);
            path.pop_back();
        }
    }
    vector<vector<int>> combinationSum(vector<int>& candidates, int target) {
        sort(candidates.begin(), candidates.end());
        vector<vector<int>> out; vector<int> path;
        dfs(candidates, 0, target, path, out);
        return out;
    }
};

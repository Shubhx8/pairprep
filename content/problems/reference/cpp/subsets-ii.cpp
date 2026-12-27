class Solution {
public:
    void dfs(vector<int>& nums, int start, vector<int>& path, vector<vector<int>>& out) {
        out.push_back(path);
        for (int i = start; i < static_cast<int>(nums.size()); ++i) {
            if (i > start && nums[i] == nums[i - 1]) continue;
            path.push_back(nums[i]);
            dfs(nums, i + 1, path, out);
            path.pop_back();
        }
    }
    vector<vector<int>> subsetsWithDup(vector<int>& nums) {
        sort(nums.begin(), nums.end());
        vector<vector<int>> out; vector<int> path;
        dfs(nums, 0, path, out);
        return out;
    }
};

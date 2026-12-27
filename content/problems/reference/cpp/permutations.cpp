class Solution {
public:
    void dfs(vector<int>& nums, int i, vector<vector<int>>& out) {
        if (i == static_cast<int>(nums.size())) { out.push_back(nums); return; }
        for (int j = i; j < static_cast<int>(nums.size()); ++j) {
            swap(nums[i], nums[j]);
            dfs(nums, i + 1, out);
            swap(nums[i], nums[j]);
        }
    }
    vector<vector<int>> permute(vector<int>& nums) {
        vector<vector<int>> out;
        dfs(nums, 0, out);
        return out;
    }
};

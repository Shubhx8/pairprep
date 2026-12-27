class Solution {
public:
    vector<vector<int>> subsets(vector<int>& nums) {
        vector<vector<int>> out = {{}};
        for (int x : nums) {
            size_t sz = out.size();
            for (size_t i = 0; i < sz; ++i) {
                vector<int> next = out[i];
                next.push_back(x);
                out.push_back(move(next));
            }
        }
        return out;
    }
};

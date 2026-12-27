class Solution {
public:
    vector<int> topKFrequent(vector<int>& nums, int k) {
        unordered_map<int, int> freq;
        for (int x : nums) freq[x]++;
        vector<vector<int>> buckets(nums.size() + 1);
        for (auto& kv : freq) buckets[kv.second].push_back(kv.first);
        vector<int> out;
        out.reserve(k);
        for (int cnt = static_cast<int>(nums.size()); cnt >= 1 && static_cast<int>(out.size()) < k; --cnt) {
            for (int v : buckets[cnt]) {
                out.push_back(v);
                if (static_cast<int>(out.size()) == k) break;
            }
        }
        return out;
    }
};

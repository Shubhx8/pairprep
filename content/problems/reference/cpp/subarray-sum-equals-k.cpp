class Solution {
public:
    int subarraySum(vector<int>& nums, int k) {
        unordered_map<long long, int> counts;
        counts[0] = 1;
        long long prefix = 0;
        int ans = 0;
        for (int x : nums) {
            prefix += x;
            auto it = counts.find(prefix - k);
            if (it != counts.end()) ans += it->second;
            counts[prefix]++;
        }
        return ans;
    }
};

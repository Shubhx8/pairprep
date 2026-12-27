class Solution {
public:
    vector<int> twoSum(vector<int>& numbers, int target) {
        int l = 0, r = static_cast<int>(numbers.size()) - 1;
        while (l < r) {
            long long s = static_cast<long long>(numbers[l]) + numbers[r];
            if (s == target) return {l + 1, r + 1};
            if (s < target) ++l;
            else --r;
        }
        return {};
    }
};

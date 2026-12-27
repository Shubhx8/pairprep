class Solution {
public:
    int totalFruit(vector<int>& fruits) {
        unordered_map<int, int> cnt;
        int l = 0, best = 0;
        for (int r = 0; r < static_cast<int>(fruits.size()); ++r) {
            cnt[fruits[r]]++;
            while (cnt.size() > 2) {
                int lf = fruits[l++];
                if (--cnt[lf] == 0) cnt.erase(lf);
            }
            best = max(best, r - l + 1);
        }
        return best;
    }
};

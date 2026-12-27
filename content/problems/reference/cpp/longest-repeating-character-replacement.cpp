class Solution {
public:
    int characterReplacement(string& s, int k) {
        int cnt[26] = {0};
        int l = 0, maxF = 0, best = 0;
        for (int r = 0; r < static_cast<int>(s.size()); ++r) {
            int idx = s[r] - 'A';
            maxF = max(maxF, ++cnt[idx]);
            while ((r - l + 1) - maxF > k) {
                --cnt[s[l] - 'A'];
                ++l;
            }
            best = max(best, r - l + 1);
        }
        return best;
    }
};

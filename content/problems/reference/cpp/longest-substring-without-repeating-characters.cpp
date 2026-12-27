class Solution {
public:
    int lengthOfLongestSubstring(string& s) {
        int last[256];
        fill(last, last + 256, -1);
        int l = 0, best = 0;
        for (int r = 0; r < static_cast<int>(s.size()); ++r) {
            unsigned char c = static_cast<unsigned char>(s[r]);
            if (last[c] >= l) l = last[c] + 1;
            last[c] = r;
            best = max(best, r - l + 1);
        }
        return best;
    }
};

class Solution {
public:
    bool checkInclusion(string& s1, string& s2) {
        int m = static_cast<int>(s1.size()), n = static_cast<int>(s2.size());
        if (m > n) return false;
        int need[26] = {0}, win[26] = {0};
        for (int i = 0; i < m; ++i) { need[s1[i] - 'a']++; win[s2[i] - 'a']++; }
        auto eq = [&]() {
            for (int k = 0; k < 26; ++k) if (need[k] != win[k]) return false;
            return true;
        };
        if (eq()) return true;
        for (int i = m; i < n; ++i) {
            win[s2[i] - 'a']++;
            win[s2[i - m] - 'a']--;
            if (eq()) return true;
        }
        return false;
    }
};

class Solution {
public:
    string minWindow(string& s, string& t) {
        if (t.empty() || t.size() > s.size()) return "";
        int need[128] = {0}, win[128] = {0};
        int required = 0;
        for (unsigned char c : t) if (need[c]++ == 0) ++required;
        int formed = 0, l = 0;
        int bestLen = static_cast<int>(s.size()) + 1, bestL = 0;
        for (int r = 0; r < static_cast<int>(s.size()); ++r) {
            unsigned char c = static_cast<unsigned char>(s[r]);
            if (++win[c] == need[c] && need[c] > 0) ++formed;
            while (formed == required) {
                if (r - l + 1 < bestLen) { bestLen = r - l + 1; bestL = l; }
                unsigned char lc = static_cast<unsigned char>(s[l++]);
                if (need[lc] > 0 && --win[lc] < need[lc]) --formed;
            }
        }
        return bestLen > static_cast<int>(s.size()) ? "" : s.substr(bestL, bestLen);
    }
};

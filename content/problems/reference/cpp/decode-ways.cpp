class Solution {
public:
    int numDecodings(string& s) {
        if (s.empty() || s[0] == '0') return 0;
        int p2 = 1, p1 = 1;
        for (size_t i = 1; i < s.size(); ++i) {
            int cur = 0;
            if (s[i] != '0') cur += p1;
            int two = (s[i - 1] - '0') * 10 + (s[i] - '0');
            if (two >= 10 && two <= 26) cur += p2;
            p2 = p1; p1 = cur;
        }
        return p1;
    }
};

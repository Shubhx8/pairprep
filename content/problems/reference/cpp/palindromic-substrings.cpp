class Solution {
public:
    int countSubstrings(string& s) {
        int n = static_cast<int>(s.size()), ans = 0;
        auto expand = [&](int l, int r) {
            int c = 0;
            while (l >= 0 && r < n && s[l] == s[r]) { ++c; --l; ++r; }
            return c;
        };
        for (int i = 0; i < n; ++i) ans += expand(i, i) + expand(i, i + 1);
        return ans;
    }
};

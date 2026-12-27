class Solution {
public:
    string multiply(string& a, string& b) {
        if (a == "0" || b == "0") return "0";
        int m = static_cast<int>(a.size()), n = static_cast<int>(b.size());
        vector<int> res(m + n, 0);
        for (int i = m - 1; i >= 0; --i)
            for (int j = n - 1; j >= 0; --j) {
                int p = (a[i] - '0') * (b[j] - '0') + res[i + j + 1];
                res[i + j + 1] = p % 10;
                res[i + j] += p / 10;
            }
        size_t idx = 0;
        while (idx < res.size() - 1 && res[idx] == 0) ++idx;
        string out; out.reserve(res.size() - idx);
        for (; idx < res.size(); ++idx) out.push_back(static_cast<char>('0' + res[idx]));
        return out;
    }
};

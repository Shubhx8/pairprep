class Solution {
public:
    int countComponents(int n, vector<vector<int>>& edges) {
        vector<int> p(n);
        for (int i = 0; i < n; ++i) p[i] = i;
        auto find = [&](int x) {
            while (p[x] != x) { p[x] = p[p[x]]; x = p[x]; }
            return x;
        };
        int comps = n;
        for (const auto& e : edges) {
            int ra = find(e[0]), rb = find(e[1]);
            if (ra != rb) { p[ra] = rb; --comps; }
        }
        return comps;
    }
};

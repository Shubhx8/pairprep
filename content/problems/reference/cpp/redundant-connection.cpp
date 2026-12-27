class Solution {
public:
    vector<int> findRedundantConnection(vector<vector<int>>& edges) {
        int n = static_cast<int>(edges.size());
        vector<int> p(n + 1);
        for (int i = 0; i <= n; ++i) p[i] = i;
        auto find = [&](int x) {
            while (p[x] != x) { p[x] = p[p[x]]; x = p[x]; }
            return x;
        };
        for (const auto& e : edges) {
            int ra = find(e[0]), rb = find(e[1]);
            if (ra == rb) return e;
            p[ra] = rb;
        }
        return {};
    }
};

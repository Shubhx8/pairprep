class Solution {
public:
    vector<vector<int>> verticalTraversal(TreeNode* root) {
        vector<vector<int>> out;
        if (!root) return out;
        struct Entry { int c; int r; int val; };
        vector<Entry> nodes;
        struct Item { TreeNode* n; int r; int c; };
        queue<Item> q;
        q.push({root, 0, 0});
        while (!q.empty()) {
            auto [node, r, c] = q.front(); q.pop();
            nodes.push_back({c, r, node->val});
            if (node->left) q.push({node->left, r + 1, c - 1});
            if (node->right) q.push({node->right, r + 1, c + 1});
        }
        sort(nodes.begin(), nodes.end(), [](const Entry& a, const Entry& b) {
            if (a.c != b.c) return a.c < b.c;
            if (a.r != b.r) return a.r < b.r;
            return a.val < b.val;
        });
        int prevC = INT_MIN;
        for (const auto& e : nodes) {
            if (out.empty() || e.c != prevC) { out.push_back({}); prevC = e.c; }
            out.back().push_back(e.val);
        }
        return out;
    }
};

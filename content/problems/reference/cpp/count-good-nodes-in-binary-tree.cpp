class Solution {
public:
    int goodNodes(TreeNode* root) {
        if (!root) return 0;
        int count = 0;
        vector<pair<TreeNode*, int>> st = {{root, root->val}};
        while (!st.empty()) {
            auto [node, mx] = st.back(); st.pop_back();
            if (node->val >= mx) { ++count; mx = node->val; }
            if (node->left) st.push_back({node->left, mx});
            if (node->right) st.push_back({node->right, mx});
        }
        return count;
    }
};

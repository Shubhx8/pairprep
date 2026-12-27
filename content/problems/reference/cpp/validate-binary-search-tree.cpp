class Solution {
public:
    bool isValidBST(TreeNode* root) {
        struct Frame { TreeNode* n; long long lo; long long hi; };
        vector<Frame> st = {{root, LLONG_MIN, LLONG_MAX}};
        while (!st.empty()) {
            auto [node, lo, hi] = st.back(); st.pop_back();
            if (node->val <= lo || node->val >= hi) return false;
            if (node->left) st.push_back({node->left, lo, node->val});
            if (node->right) st.push_back({node->right, node->val, hi});
        }
        return true;
    }
};

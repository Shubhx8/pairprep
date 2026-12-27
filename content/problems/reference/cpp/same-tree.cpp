class Solution {
public:
    bool isSameTree(TreeNode* p, TreeNode* q) {
        vector<pair<TreeNode*, TreeNode*>> st = {{p, q}};
        while (!st.empty()) {
            auto [a, b] = st.back(); st.pop_back();
            if (!a && !b) continue;
            if (!a || !b || a->val != b->val) return false;
            st.push_back({a->left, b->left});
            st.push_back({a->right, b->right});
        }
        return true;
    }
};

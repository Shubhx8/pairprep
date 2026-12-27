class Solution {
public:
    bool isBalanced(TreeNode* root) {
        if (!root) return true;
        unordered_map<TreeNode*, int> h;
        vector<pair<TreeNode*, bool>> st = {{root, false}};
        while (!st.empty()) {
            auto [node, vis] = st.back(); st.pop_back();
            if (vis) {
                int lh = node->left ? h[node->left] : 0;
                int rh = node->right ? h[node->right] : 0;
                if (abs(lh - rh) > 1) return false;
                h[node] = 1 + max(lh, rh);
            } else {
                st.push_back({node, true});
                if (node->left) st.push_back({node->left, false});
                if (node->right) st.push_back({node->right, false});
            }
        }
        return true;
    }
};

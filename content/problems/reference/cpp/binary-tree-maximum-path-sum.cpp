class Solution {
public:
    int maxPathSum(TreeNode* root) {
        int best = root->val;
        unordered_map<TreeNode*, int> gain;
        vector<pair<TreeNode*, bool>> st = {{root, false}};
        while (!st.empty()) {
            auto [node, vis] = st.back(); st.pop_back();
            if (vis) {
                int lg = node->left ? max(0, gain[node->left]) : 0;
                int rg = node->right ? max(0, gain[node->right]) : 0;
                best = max(best, node->val + lg + rg);
                gain[node] = node->val + max(lg, rg);
            } else {
                st.push_back({node, true});
                if (node->left) st.push_back({node->left, false});
                if (node->right) st.push_back({node->right, false});
            }
        }
        return best;
    }
};

class Solution {
public:
    bool isSame(TreeNode* a, TreeNode* b) {
        vector<pair<TreeNode*, TreeNode*>> st = {{a, b}};
        while (!st.empty()) {
            auto [x, y] = st.back(); st.pop_back();
            if (!x && !y) continue;
            if (!x || !y || x->val != y->val) return false;
            st.push_back({x->left, y->left});
            st.push_back({x->right, y->right});
        }
        return true;
    }
    bool isSubtree(TreeNode* root, TreeNode* subRoot) {
        queue<TreeNode*> q;
        q.push(root);
        while (!q.empty()) {
            TreeNode* node = q.front(); q.pop();
            if (!node) continue;
            if (node->val == subRoot->val && isSame(node, subRoot)) return true;
            if (node->left) q.push(node->left);
            if (node->right) q.push(node->right);
        }
        return false;
    }
};

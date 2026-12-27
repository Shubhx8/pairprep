class Solution {
public:
    int lowestCommonAncestor(TreeNode* root, int p, int q) {
        int lo = min(p, q), hi = max(p, q);
        TreeNode* cur = root;
        while (cur) {
            if (hi < cur->val) cur = cur->left;
            else if (lo > cur->val) cur = cur->right;
            else return cur->val;
        }
        return 0;
    }
};

class Solution {
public:
    TreeNode* build(vector<int>& pre, unordered_map<int, int>& pos, int& idx, int lo, int hi) {
        if (lo > hi) return nullptr;
        int val = pre[idx++];
        TreeNode* node = new TreeNode(val);
        int mid = pos[val];
        node->left = build(pre, pos, idx, lo, mid - 1);
        node->right = build(pre, pos, idx, mid + 1, hi);
        return node;
    }
    TreeNode* buildTree(vector<int>& preorder, vector<int>& inorder) {
        unordered_map<int, int> pos;
        for (int i = 0; i < static_cast<int>(inorder.size()); ++i) pos[inorder[i]] = i;
        int idx = 0;
        return build(preorder, pos, idx, 0, static_cast<int>(inorder.size()) - 1);
    }
};

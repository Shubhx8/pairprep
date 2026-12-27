class Solution {
public:
    void setZeroes(vector<vector<int>>& mat) {
        int m = static_cast<int>(mat.size()), n = static_cast<int>(mat[0].size());
        bool fr = false, fc = false;
        for (int c = 0; c < n; ++c) if (mat[0][c] == 0) fr = true;
        for (int r = 0; r < m; ++r) if (mat[r][0] == 0) fc = true;
        for (int r = 1; r < m; ++r)
            for (int c = 1; c < n; ++c)
                if (mat[r][c] == 0) { mat[r][0] = 0; mat[0][c] = 0; }
        for (int r = 1; r < m; ++r)
            for (int c = 1; c < n; ++c)
                if (mat[r][0] == 0 || mat[0][c] == 0) mat[r][c] = 0;
        if (fr) for (int c = 0; c < n; ++c) mat[0][c] = 0;
        if (fc) for (int r = 0; r < m; ++r) mat[r][0] = 0;
    }
};

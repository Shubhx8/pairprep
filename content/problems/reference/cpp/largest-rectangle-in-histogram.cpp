class Solution {
public:
    int largestRectangleArea(vector<int>& heights) {
        vector<int> st;
        int best = 0;
        int n = static_cast<int>(heights.size());
        for (int i = 0; i <= n; ++i) {
            int cur = (i < n) ? heights[i] : 0;
            while (!st.empty() && heights[st.back()] > cur) {
                int h = heights[st.back()]; st.pop_back();
                int w = st.empty() ? i : i - st.back() - 1;
                best = max(best, h * w);
            }
            st.push_back(i);
        }
        return best;
    }
};

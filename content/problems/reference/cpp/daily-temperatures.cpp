class Solution {
public:
    vector<int> dailyTemperatures(vector<int>& temperatures) {
        int n = static_cast<int>(temperatures.size());
        vector<int> ans(n, 0), st;
        for (int i = 0; i < n; ++i) {
            while (!st.empty() && temperatures[st.back()] < temperatures[i]) {
                int prev = st.back(); st.pop_back();
                ans[prev] = i - prev;
            }
            st.push_back(i);
        }
        return ans;
    }
};

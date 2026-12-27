class Solution {
public:
    int minMeetingRooms(vector<vector<int>>& intervals) {
        int n = static_cast<int>(intervals.size());
        vector<int> s(n), e(n);
        for (int i = 0; i < n; ++i) { s[i] = intervals[i][0]; e[i] = intervals[i][1]; }
        sort(s.begin(), s.end()); sort(e.begin(), e.end());
        int used = 0, best = 0, j = 0;
        for (int i = 0; i < n; ++i) {
            while (j < n && e[j] <= s[i]) { --used; ++j; }
            best = max(best, ++used);
        }
        return best;
    }
};

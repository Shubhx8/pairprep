class Solution {
public:
    int leastInterval(vector<string>& tasks, int n) {
        int cnt[26] = {0};
        int maxF = 0;
        for (const string& t : tasks) maxF = max(maxF, ++cnt[t[0] - 'A']);
        int numMax = 0;
        for (int c : cnt) if (c == maxF) ++numMax;
        return max(static_cast<int>(tasks.size()), (maxF - 1) * (n + 1) + numMax);
    }
};

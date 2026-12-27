class Solution {
public:
    int jobScheduling(vector<int>& startTime, vector<int>& endTime, vector<int>& profit) {
        int n = static_cast<int>(startTime.size());
        struct Job { int e; int s; int p; };
        vector<Job> jobs(n);
        for (int i = 0; i < n; ++i) jobs[i] = {endTime[i], startTime[i], profit[i]};
        sort(jobs.begin(), jobs.end(), [](const Job& a, const Job& b) { return a.e < b.e; });
        vector<int> ends = {0}, dp = {0};
        for (const auto& j : jobs) {
            int idx = static_cast<int>(upper_bound(ends.begin(), ends.end(), j.s) - ends.begin()) - 1;
            int best = max(dp.back(), dp[idx] + j.p);
            ends.push_back(j.e);
            dp.push_back(best);
        }
        return dp.back();
    }
};

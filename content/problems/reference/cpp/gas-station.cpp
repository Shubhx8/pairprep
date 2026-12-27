class Solution {
public:
    int canCompleteCircuit(vector<int>& gas, vector<int>& cost) {
        long long total = 0, tank = 0;
        int start = 0;
        for (int i = 0; i < static_cast<int>(gas.size()); ++i) {
            int diff = gas[i] - cost[i];
            total += diff; tank += diff;
            if (tank < 0) { tank = 0; start = i + 1; }
        }
        return total < 0 ? -1 : start;
    }
};

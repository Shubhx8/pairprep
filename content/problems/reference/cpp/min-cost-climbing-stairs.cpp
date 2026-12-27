class Solution {
public:
    int minCostClimbingStairs(vector<int>& cost) {
        int a = 0, b = 0;
        for (int c : cost) { int next = min(a, b) + c; a = b; b = next; }
        return min(a, b);
    }
};

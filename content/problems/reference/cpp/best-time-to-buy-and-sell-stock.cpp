class Solution {
public:
    int maxProfit(vector<int>& prices) {
        int minP = prices[0], best = 0;
        for (int p : prices) {
            if (p < minP) minP = p;
            else if (p - minP > best) best = p - minP;
        }
        return best;
    }
};

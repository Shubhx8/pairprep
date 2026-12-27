class Solution {
public:
    bool isNStraightHand(vector<int>& hand, int groupSize) {
        if (hand.size() % groupSize != 0) return false;
        map<int, int> cnt;
        for (int x : hand) cnt[x]++;
        for (auto& [x, c] : cnt) {
            if (c > 0) {
                int need = c;
                for (int i = 0; i < groupSize; ++i) {
                    auto it = cnt.find(x + i);
                    if (it == cnt.end() || it->second < need) return false;
                    it->second -= need;
                }
            }
        }
        return true;
    }
};

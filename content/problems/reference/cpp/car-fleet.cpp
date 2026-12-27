class Solution {
public:
    int carFleet(int target, vector<int>& position, vector<int>& speed) {
        int n = static_cast<int>(position.size());
        vector<pair<int, int>> cars(n);
        for (int i = 0; i < n; ++i) cars[i] = {position[i], speed[i]};
        sort(cars.begin(), cars.end(), [](const auto& a, const auto& b) { return a.first > b.first; });
        int fleets = 0;
        double maxTime = 0.0;
        for (const auto& c : cars) {
            double t = static_cast<double>(target - c.first) / c.second;
            if (t > maxTime) {
                ++fleets;
                maxTime = t;
            }
        }
        return fleets;
    }
};

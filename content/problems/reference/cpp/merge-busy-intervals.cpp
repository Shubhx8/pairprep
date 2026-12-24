// MIT License - PairPrep Original Starter Problem Bank (merge-busy-intervals)
#include <algorithm>
#include <iostream>
#include <utility>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);

    int m = 0;
    if (!(std::cin >> m)) return 0;
    if (m == 0) {
        std::cout << "0\n";
        return 0;
    }

    std::vector<std::pair<long long, long long>> intervals(m);
    for (int i = 0; i < m; ++i) {
        std::cin >> intervals[i].first >> intervals[i].second;
    }
    std::sort(intervals.begin(), intervals.end());

    std::vector<std::pair<long long, long long>> merged;
    merged.push_back(intervals[0]);
    for (int i = 1; i < m; ++i) {
        if (intervals[i].first <= merged.back().second) {
            if (intervals[i].second > merged.back().second) {
                merged.back().second = intervals[i].second;
            }
        } else {
            merged.push_back(intervals[i]);
        }
    }

    std::cout << merged.size() << '\n';
    for (const auto& iv : merged) {
        std::cout << iv.first << ' ' << iv.second << '\n';
    }
    return 0;
}

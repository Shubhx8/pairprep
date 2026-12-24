// MIT License - PairPrep Original Starter Problem Bank (two-target-sum)
#include <iostream>
#include <unordered_map>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);

    int n = 0;
    long long target = 0;
    if (!(std::cin >> n >> target)) return 0;

    std::unordered_map<long long, int> seen;
    seen.reserve(static_cast<size_t>(n) * 2);

    for (int j = 0; j < n; ++j) {
        long long val = 0;
        std::cin >> val;
        long long need = target - val;
        auto it = seen.find(need);
        if (it != seen.end()) {
            std::cout << it->second << ' ' << j << '\n';
            return 0;
        }
        seen.emplace(val, j);
    }

    std::cout << "-1 -1\n";
    return 0;
}

// MIT License - PairPrep Original Starter Problem Bank (subarray-sum-count)
#include <iostream>
#include <unordered_map>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);

    int n = 0;
    long long target = 0;
    if (!(std::cin >> n >> target)) return 0;

    std::unordered_map<long long, long long> freq;
    freq.reserve(static_cast<size_t>(n) * 2);
    freq[0] = 1;

    long long prefix = 0;
    long long total = 0;
    for (int i = 0; i < n; ++i) {
        long long val = 0;
        std::cin >> val;
        prefix += val;
        auto it = freq.find(prefix - target);
        if (it != freq.end()) {
            total += it->second;
        }
        freq[prefix] += 1;
    }

    std::cout << total << '\n';
    return 0;
}

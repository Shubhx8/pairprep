// MIT License - PairPrep Original Starter Problem Bank (rotate-slice-right)
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);

    int n = 0, l = 0, r = 0;
    long long k = 0;
    if (!(std::cin >> n >> l >> r >> k)) return 0;

    std::vector<long long> arr(n);
    for (int i = 0; i < n; ++i) std::cin >> arr[i];

    int len = r - l + 1;
    int shift = static_cast<int>(k % len);
    if (shift > 0) {
        std::reverse(arr.begin() + l, arr.begin() + r + 1);
        std::reverse(arr.begin() + l, arr.begin() + l + shift);
        std::reverse(arr.begin() + l + shift, arr.begin() + r + 1);
    }

    for (int i = 0; i < n; ++i) {
        if (i) std::cout << ' ';
        std::cout << arr[i];
    }
    std::cout << '\n';
    return 0;
}

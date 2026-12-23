// MIT License - PairPrep Original Starter Problem Bank (longest-unique-window)
#include <array>
#include <iostream>
#include <string>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);

    std::string s;
    if (!std::getline(std::cin, s)) s.clear();
    if (!s.empty() && s.back() == '\r') s.pop_back();

    std::array<int, 256> lastSeen;
    lastSeen.fill(-1);

    int left = 0;
    int bestLen = 0;
    int bestStart = 0;

    for (int right = 0; right < static_cast<int>(s.size()); ++right) {
        unsigned char c = static_cast<unsigned char>(s[right]);
        if (lastSeen[c] >= left) {
            left = lastSeen[c] + 1;
        }
        lastSeen[c] = right;
        int curLen = right - left + 1;
        if (curLen > bestLen) {
            bestLen = curLen;
            bestStart = left;
        }
    }

    std::cout << bestLen << ' ' << bestStart << '\n';
    return 0;
}

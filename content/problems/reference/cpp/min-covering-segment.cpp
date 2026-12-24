// MIT License - PairPrep Original Starter Problem Bank (min-covering-segment)
#include <array>
#include <iostream>
#include <string>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);

    std::string s, t;
    if (!(std::cin >> s >> t)) return 0;

    std::array<int, 256> need{};
    std::array<int, 256> window{};
    int required = 0;
    for (char ch : t) {
        unsigned char c = static_cast<unsigned char>(ch);
        if (need[c] == 0) ++required;
        ++need[c];
    }

    int formed = 0;
    size_t left = 0;
    size_t bestLen = s.size() + 1;
    size_t bestStart = 0;

    for (size_t right = 0; right < s.size(); ++right) {
        unsigned char c = static_cast<unsigned char>(s[right]);
        ++window[c];
        if (need[c] > 0 && window[c] == need[c]) {
            ++formed;
        }
        while (formed == required) {
            size_t curLen = right - left + 1;
            if (curLen < bestLen) {
                bestLen = curLen;
                bestStart = left;
            }
            unsigned char drop = static_cast<unsigned char>(s[left]);
            --window[drop];
            if (need[drop] > 0 && window[drop] < need[drop]) {
                --formed;
            }
            ++left;
        }
    }

    if (bestLen > s.size()) {
        std::cout << "NONE\n";
    } else {
        std::cout << s.substr(bestStart, bestLen) << '\n';
    }
    return 0;
}

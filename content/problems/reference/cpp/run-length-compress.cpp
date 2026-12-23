// MIT License - PairPrep Original Starter Problem Bank (run-length-compress)
#include <iostream>
#include <string>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);

    std::string s;
    if (!(std::cin >> s)) return 0;

    std::string encoded;
    encoded.reserve(s.size());

    size_t i = 0;
    while (i < s.size()) {
        size_t j = i + 1;
        while (j < s.size() && s[j] == s[i]) ++j;
        encoded.push_back(s[i]);
        encoded += std::to_string(j - i);
        i = j;
    }

    std::cout << (encoded.size() < s.size() ? encoded : s) << '\n';
    return 0;
}

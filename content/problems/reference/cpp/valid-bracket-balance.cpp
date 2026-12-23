// MIT License - PairPrep Original Starter Problem Bank (valid-bracket-balance)
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);

    std::string line;
    if (!std::getline(std::cin, line)) line.clear();
    if (!line.empty() && line.back() == '\r') line.pop_back();

    std::vector<char> st;
    for (char ch : line) {
        if (ch == '(' || ch == '[' || ch == '{') {
            st.push_back(ch);
        } else if (ch == ')' || ch == ']' || ch == '}') {
            char expected = (ch == ')') ? '(' : (ch == ']') ? '[' : '{';
            if (st.empty() || st.back() != expected) {
                std::cout << "MISMATCH\n";
                return 0;
            }
            st.pop_back();
        }
    }

    std::cout << (st.empty() ? "BALANCED" : "MISMATCH") << '\n';
    return 0;
}

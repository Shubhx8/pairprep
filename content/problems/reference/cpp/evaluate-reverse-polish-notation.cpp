class Solution {
public:
    int evalRPN(vector<string>& tokens) {
        vector<long long> st;
        for (const string& tok : tokens) {
            if (tok == "+" || tok == "-" || tok == "*" || tok == "/") {
                long long b = st.back(); st.pop_back();
                long long a = st.back(); st.pop_back();
                if (tok == "+") st.push_back(a + b);
                else if (tok == "-") st.push_back(a - b);
                else if (tok == "*") st.push_back(a * b);
                else st.push_back(a / b);
            } else {
                st.push_back(stoll(tok));
            }
        }
        return static_cast<int>(st.back());
    }
};

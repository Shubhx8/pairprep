class Solution {
public:
    string decodeString(string& s) {
        vector<pair<string, int>> st;
        string cur;
        int num = 0;
        for (char ch : s) {
            if (isdigit(static_cast<unsigned char>(ch))) {
                num = num * 10 + (ch - '0');
            } else if (ch == '[') {
                st.push_back({cur, num});
                cur.clear();
                num = 0;
            } else if (ch == ']') {
                auto prev = move(st.back()); st.pop_back();
                string next = move(prev.first);
                for (int i = 0; i < prev.second; ++i) next += cur;
                cur = move(next);
            } else {
                cur.push_back(ch);
            }
        }
        return cur;
    }
};

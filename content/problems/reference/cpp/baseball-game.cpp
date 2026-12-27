class Solution {
public:
    int calPoints(vector<string>& operations) {
        vector<int> st;
        for (const string& op : operations) {
            if (op == "+") {
                int n = static_cast<int>(st.size());
                st.push_back(st[n - 1] + st[n - 2]);
            } else if (op == "D") {
                st.push_back(st.back() * 2);
            } else if (op == "C") {
                st.pop_back();
            } else {
                st.push_back(stoi(op));
            }
        }
        int total = 0;
        for (int x : st) total += x;
        return total;
    }
};

class Solution {
public:
    vector<int> mergeKLists(vector<vector<int>>& lists) {
        struct Node { int val; int li; int idx; };
        auto cmp = [](const Node& a, const Node& b) { return a.val > b.val; };
        priority_queue<Node, vector<Node>, decltype(cmp)> pq(cmp);
        for (int i = 0; i < static_cast<int>(lists.size()); ++i) {
            if (!lists[i].empty()) pq.push({lists[i][0], i, 0});
        }
        vector<int> out;
        while (!pq.empty()) {
            Node cur = pq.top(); pq.pop();
            out.push_back(cur.val);
            if (cur.idx + 1 < static_cast<int>(lists[cur.li].size())) {
                pq.push({lists[cur.li][cur.idx + 1], cur.li, cur.idx + 1});
            }
        }
        return out;
    }
};

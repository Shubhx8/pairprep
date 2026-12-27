class Solution {
public:
    long long pickGifts(vector<int>& gifts, int k) {
        priority_queue<long long> pq(gifts.begin(), gifts.end());
        for (int i = 0; i < k; ++i) {
            long long x = pq.top(); pq.pop();
            if (x == 1) { pq.push(1); break; }
            long long r = static_cast<long long>(sqrt(static_cast<double>(x)));
            while ((r + 1) * (r + 1) <= x) ++r;
            while (r * r > x) --r;
            pq.push(r);
        }
        long long total = 0;
        while (!pq.empty()) { total += pq.top(); pq.pop(); }
        return total;
    }
};

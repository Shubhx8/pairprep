class Solution {
public:
    double findMedianSortedArrays(vector<int>& nums1, vector<int>& nums2) {
        if (nums1.size() > nums2.size()) return findMedianSortedArrays(nums2, nums1);
        int m = static_cast<int>(nums1.size()), n = static_cast<int>(nums2.size());
        int lo = 0, hi = m, half = (m + n + 1) / 2;
        const long long INF = (1LL << 60);
        while (lo <= hi) {
            int i = (lo + hi) / 2;
            int j = half - i;
            long long l1 = (i == 0) ? -INF : nums1[i - 1];
            long long r1 = (i == m) ? INF : nums1[i];
            long long l2 = (j == 0) ? -INF : nums2[j - 1];
            long long r2 = (j == n) ? INF : nums2[j];
            if (l1 <= r2 && l2 <= r1) {
                if ((m + n) % 2 == 1) return static_cast<double>(max(l1, l2));
                return (max(l1, l2) + min(r1, r2)) / 2.0;
            }
            if (l1 > r2) hi = i - 1;
            else lo = i + 1;
        }
        return 0.0;
    }
};

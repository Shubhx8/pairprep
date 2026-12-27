class Solution:
    def findMedianSortedArrays(self, nums1: List[int], nums2: List[int]) -> float:
        if len(nums1) > len(nums2):
            nums1, nums2 = nums2, nums1
        m, n = len(nums1), len(nums2)
        lo, hi = 0, m
        half = (m + n + 1) // 2
        INF = 10**18
        while lo <= hi:
            i = (lo + hi) // 2
            j = half - i
            l1 = -INF if i == 0 else nums1[i - 1]
            r1 = INF if i == m else nums1[i]
            l2 = -INF if j == 0 else nums2[j - 1]
            r2 = INF if j == n else nums2[j]
            if l1 <= r2 and l2 <= r1:
                if (m + n) % 2 == 1:
                    return float(max(l1, l2))
                return (max(l1, l2) + min(r1, r2)) / 2.0
            if l1 > r2:
                hi = i - 1
            else:
                lo = i + 1
        return 0.0

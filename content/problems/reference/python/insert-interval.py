class Solution:
    def insert(self, intervals: List[List[int]], newInterval: List[int]) -> List[List[int]]:
        out: List[List[int]] = []
        i, n = 0, len(intervals)
        ns, ne = newInterval
        while i < n and intervals[i][1] < ns:
            out.append(intervals[i]); i += 1
        while i < n and intervals[i][0] <= ne:
            ns = min(ns, intervals[i][0])
            ne = max(ne, intervals[i][1])
            i += 1
        out.append([ns, ne])
        while i < n:
            out.append(intervals[i]); i += 1
        return out

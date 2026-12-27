class Solution:
    def minMeetingRooms(self, intervals: List[List[int]]) -> int:
        starts = sorted(iv[0] for iv in intervals)
        ends = sorted(iv[1] for iv in intervals)
        used = best = j = 0
        for s in starts:
            while j < len(ends) and ends[j] <= s:
                used -= 1; j += 1
            used += 1
            if used > best: best = used
        return best

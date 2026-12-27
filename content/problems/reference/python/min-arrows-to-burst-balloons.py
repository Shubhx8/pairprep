class Solution:
    def findMinArrowShots(self, points: List[List[int]]) -> int:
        points.sort(key=lambda p: p[1])
        arrows = 1
        pos = points[0][1]
        for s, e in points[1:]:
            if s > pos:
                arrows += 1
                pos = e
        return arrows

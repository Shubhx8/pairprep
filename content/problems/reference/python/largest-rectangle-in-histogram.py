class Solution:
    def largestRectangleArea(self, heights: List[int]) -> int:
        st: List[int] = []
        best = 0
        n = len(heights)
        for i in range(n + 1):
            cur = heights[i] if i < n else 0
            while st and heights[st[-1]] > cur:
                h = heights[st.pop()]
                w = i if not st else i - st[-1] - 1
                area = h * w
                if area > best:
                    best = area
            st.append(i)
        return best

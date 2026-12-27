class Solution:
    def dailyTemperatures(self, temperatures: List[int]) -> List[int]:
        n = len(temperatures)
        ans = [0] * n
        st: List[int] = []
        for i, t in enumerate(temperatures):
            while st and temperatures[st[-1]] < t:
                prev = st.pop()
                ans[prev] = i - prev
            st.append(i)
        return ans

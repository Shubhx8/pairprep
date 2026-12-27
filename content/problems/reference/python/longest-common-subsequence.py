class Solution:
    def longestCommonSubsequence(self, text1: str, text2: str) -> int:
        m, n = len(text1), len(text2)
        dp = [0] * (n + 1)
        for i in range(m):
            prev = 0
            ch = text1[i]
            for j in range(n):
                tmp = dp[j + 1]
                if ch == text2[j]:
                    dp[j + 1] = prev + 1
                elif dp[j] > dp[j + 1]:
                    dp[j + 1] = dp[j]
                prev = tmp
        return dp[n]

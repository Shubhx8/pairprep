class Solution:
    def isAnagram(self, s: str, t: str) -> bool:
        if len(s) != len(t):
            return False
        cnt = [0] * 26
        for ch in s:
            cnt[ord(ch) - 97] += 1
        for ch in t:
            i = ord(ch) - 97
            cnt[i] -= 1
            if cnt[i] < 0:
                return False
        return True

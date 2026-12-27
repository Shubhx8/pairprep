class Solution:
    def characterReplacement(self, s: str, k: int) -> int:
        cnt = [0] * 26
        l = max_f = best = 0
        for r, ch in enumerate(s):
            idx = ord(ch) - 65
            cnt[idx] += 1
            if cnt[idx] > max_f:
                max_f = cnt[idx]
            while (r - l + 1) - max_f > k:
                cnt[ord(s[l]) - 65] -= 1
                l += 1
            if r - l + 1 > best:
                best = r - l + 1
        return best

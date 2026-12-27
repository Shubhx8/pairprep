class Solution:
    def minWindow(self, s: str, t: str) -> str:
        if not t or len(t) > len(s):
            return ''
        need = collections.Counter(t)
        win: Dict[str, int] = {}
        required = len(need)
        formed = 0
        l = 0
        best_len = len(s) + 1
        best_l = 0
        for r, ch in enumerate(s):
            win[ch] = win.get(ch, 0) + 1
            if ch in need and win[ch] == need[ch]:
                formed += 1
            while formed == required:
                if r - l + 1 < best_len:
                    best_len = r - l + 1
                    best_l = l
                lc = s[l]
                win[lc] -= 1
                if lc in need and win[lc] < need[lc]:
                    formed -= 1
                l += 1
        return '' if best_len > len(s) else s[best_l:best_l + best_len]

# MIT License - PairPrep Original Starter Problem Bank (min-covering-segment)
import sys


def solve() -> None:
    lines = sys.stdin.read().splitlines()
    if len(lines) < 2:
        return
    s, t = lines[0], lines[1]
    need: dict[str, int] = {}
    for ch in t:
        need[ch] = need.get(ch, 0) + 1
    required = len(need)
    formed = 0
    window: dict[str, int] = {}
    left = 0
    best_len = len(s) + 1
    best_start = 0

    for right, ch in enumerate(s):
        window[ch] = window.get(ch, 0) + 1
        if ch in need and window[ch] == need[ch]:
            formed += 1
        while formed == required:
            cur_len = right - left + 1
            if cur_len < best_len:
                best_len = cur_len
                best_start = left
            drop = s[left]
            window[drop] -= 1
            if drop in need and window[drop] < need[drop]:
                formed -= 1
            left += 1

    if best_len > len(s):
        print("NONE")
    else:
        print(s[best_start : best_start + best_len])


if __name__ == "__main__":
    solve()

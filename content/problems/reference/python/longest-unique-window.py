# MIT License - PairPrep Original Starter Problem Bank (longest-unique-window)
import sys


def solve() -> None:
    s = sys.stdin.readline().rstrip("\r\n")
    last_seen: dict[str, int] = {}
    left = 0
    best_len = 0
    best_start = 0
    for right, ch in enumerate(s):
        if ch in last_seen and last_seen[ch] >= left:
            left = last_seen[ch] + 1
        last_seen[ch] = right
        cur_len = right - left + 1
        if cur_len > best_len:
            best_len = cur_len
            best_start = left
    print(f"{best_len} {best_start}")


if __name__ == "__main__":
    solve()

# MIT License - PairPrep Original Starter Problem Bank (run-length-compress)
import sys


def solve() -> None:
    s = sys.stdin.readline().strip()
    if not s:
        return
    parts: list[str] = []
    i = 0
    n = len(s)
    while i < n:
        j = i + 1
        while j < n and s[j] == s[i]:
            j += 1
        parts.append(f"{s[i]}{j - i}")
        i = j
    encoded = "".join(parts)
    print(encoded if len(encoded) < n else s)


if __name__ == "__main__":
    solve()

# MIT License - PairPrep Original Starter Problem Bank (subarray-sum-count)
import sys


def solve() -> None:
    data = sys.stdin.read().split()
    if len(data) < 2:
        return
    n = int(data[0])
    target = int(data[1])
    freq: dict[int, int] = {0: 1}
    prefix = 0
    total = 0
    for i in range(n):
        prefix += int(data[2 + i])
        total += freq.get(prefix - target, 0)
        freq[prefix] = freq.get(prefix, 0) + 1
    print(total)


if __name__ == "__main__":
    solve()

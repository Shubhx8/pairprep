# MIT License - PairPrep Original Starter Problem Bank (two-target-sum)
import sys


def solve() -> None:
    data = sys.stdin.read().split()
    if len(data) < 2:
        return
    n = int(data[0])
    target = int(data[1])
    seen: dict[int, int] = {}
    for j in range(n):
        val = int(data[2 + j])
        need = target - val
        if need in seen:
            print(f"{seen[need]} {j}")
            return
        if val not in seen:
            seen[val] = j
    print("-1 -1")


if __name__ == "__main__":
    solve()

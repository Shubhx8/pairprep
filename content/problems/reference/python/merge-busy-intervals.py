# MIT License - PairPrep Original Starter Problem Bank (merge-busy-intervals)
import sys


def solve() -> None:
    data = sys.stdin.read().split()
    if not data:
        return
    m = int(data[0])
    if m == 0:
        print(0)
        return
    intervals = [
        (int(data[1 + 2 * i]), int(data[2 + 2 * i])) for i in range(m)
    ]
    intervals.sort()
    merged: list[list[int]] = [[intervals[0][0], intervals[0][1]]]
    for start, end in intervals[1:]:
        if start <= merged[-1][1]:
            if end > merged[-1][1]:
                merged[-1][1] = end
        else:
            merged.append([start, end])
    out = [str(len(merged))]
    for start, end in merged:
        out.append(f"{start} {end}")
    sys.stdout.write("\n".join(out) + "\n")


if __name__ == "__main__":
    solve()

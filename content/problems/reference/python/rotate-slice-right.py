# MIT License - PairPrep Original Starter Problem Bank (rotate-slice-right)
import sys


def reverse_slice(arr: list[int], start: int, end: int) -> None:
    while start < end:
        arr[start], arr[end] = arr[end], arr[start]
        start += 1
        end -= 1


def solve() -> None:
    data = sys.stdin.read().split()
    if len(data) < 4:
        return
    n, l, r, k = map(int, data[:4])
    arr = [int(x) for x in data[4 : 4 + n]]
    length = r - l + 1
    shift = k % length
    if shift > 0:
        reverse_slice(arr, l, r)
        reverse_slice(arr, l, l + shift - 1)
        reverse_slice(arr, l + shift, r)
    print(" ".join(str(x) for x in arr))


if __name__ == "__main__":
    solve()

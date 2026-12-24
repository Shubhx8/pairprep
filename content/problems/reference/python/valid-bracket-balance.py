# MIT License - PairPrep Original Starter Problem Bank (valid-bracket-balance)
import sys


def solve() -> None:
    line = sys.stdin.readline().rstrip("\r\n")
    pairs = {")": "(", "]": "[", "}": "{"}
    openers = {"(", "[", "{"}
    stack: list[str] = []
    for ch in line:
        if ch in openers:
            stack.append(ch)
        elif ch in pairs:
            if not stack or stack[-1] != pairs[ch]:
                print("MISMATCH")
                return
            stack.pop()
    print("BALANCED" if not stack else "MISMATCH")


if __name__ == "__main__":
    solve()

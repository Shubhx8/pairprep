class Solution:
    def decodeString(self, s: str) -> str:
        st: List[Tuple[str, int]] = []
        cur: List[str] = []
        num = 0
        for ch in s:
            if ch.isdigit():
                num = num * 10 + int(ch)
            elif ch == '[':
                st.append((''.join(cur), num))
                cur = []
                num = 0
            elif ch == ']':
                prev, k = st.pop()
                cur = [prev + ''.join(cur) * k]
            else:
                cur.append(ch)
        return ''.join(cur)

class Solution:
    def isNStraightHand(self, hand: List[int], groupSize: int) -> bool:
        if len(hand) % groupSize != 0:
            return False
        cnt = collections.Counter(hand)
        for x in sorted(cnt):
            c = cnt[x]
            if c > 0:
                for v in range(x, x + groupSize):
                    if cnt[v] < c:
                        return False
                    cnt[v] -= c
        return True

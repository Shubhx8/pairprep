class Solution:
    def pickGifts(self, gifts: List[int], k: int) -> int:
        h = [-g for g in gifts]
        heapq.heapify(h)
        for _ in range(k):
            x = -heapq.heappop(h)
            if x == 1:
                heapq.heappush(h, -1)
                break
            heapq.heappush(h, -math.isqrt(x))
        return -sum(h)

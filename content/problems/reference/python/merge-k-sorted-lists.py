class Solution:
    def mergeKLists(self, lists: List[List[int]]) -> List[int]:
        heap: List[Tuple[int, int, int]] = []
        for i, arr in enumerate(lists):
            if arr:
                heapq.heappush(heap, (arr[0], i, 0))
        out: List[int] = []
        while heap:
            val, li, idx = heapq.heappop(heap)
            out.append(val)
            if idx + 1 < len(lists[li]):
                heapq.heappush(heap, (lists[li][idx + 1], li, idx + 1))
        return out

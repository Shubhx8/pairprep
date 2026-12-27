class Solution:
    def topKFrequent(self, nums: List[int], k: int) -> List[int]:
        freq = collections.Counter(nums)
        buckets: List[List[int]] = [[] for _ in range(len(nums) + 1)]
        for val, cnt in freq.items():
            buckets[cnt].append(val)
        out: List[int] = []
        for cnt in range(len(nums), 0, -1):
            for val in buckets[cnt]:
                out.append(val)
                if len(out) == k:
                    return out
        return out

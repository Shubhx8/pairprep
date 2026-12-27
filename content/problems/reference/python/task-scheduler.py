class Solution:
    def leastInterval(self, tasks: List[str], n: int) -> int:
        cnt = collections.Counter(tasks)
        max_f = max(cnt.values())
        num_max = sum(1 for v in cnt.values() if v == max_f)
        return max(len(tasks), (max_f - 1) * (n + 1) + num_max)

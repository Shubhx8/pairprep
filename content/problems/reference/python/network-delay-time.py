class Solution:
    def networkDelayTime(self, times: List[List[int]], n: int, k: int) -> int:
        adj: List[List[Tuple[int, int]]] = [[] for _ in range(n + 1)]
        for u, v, w in times:
            adj[u].append((v, w))
        INF = 10**18
        dist = [INF] * (n + 1)
        dist[k] = 0
        heap = [(0, k)]
        while heap:
            d, u = heapq.heappop(heap)
            if d > dist[u]:
                continue
            for v, w in adj[u]:
                nd = d + w
                if nd < dist[v]:
                    dist[v] = nd
                    heapq.heappush(heap, (nd, v))
        mx = max(dist[1:])
        return -1 if mx >= INF else mx

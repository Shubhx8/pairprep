class Solution:
    def groupAnagrams(self, strs: List[str]) -> List[List[str]]:
        groups: Dict[Tuple[int, ...], List[str]] = collections.defaultdict(list)
        for s in strs:
            cnt = [0] * 26
            for ch in s:
                cnt[ord(ch) - 97] += 1
            groups[tuple(cnt)].append(s)
        return list(groups.values())

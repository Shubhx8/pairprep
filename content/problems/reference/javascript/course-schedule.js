// eslint-disable-next-line @typescript-eslint/no-unused-vars
var canFinish = function (numCourses, prerequisites) {
  const adj = Array.from({ length: numCourses }, () => []);
  const indeg = new Int32Array(numCourses);
  for (const [a, b] of prerequisites) {
    adj[b].push(a);
    indeg[a]++;
  }
  const q = [];
  for (let i = 0; i < numCourses; i++) if (indeg[i] === 0) q.push(i);
  let head = 0;
  while (head < q.length) {
    const u = q[head++];
    for (const v of adj[u]) if (--indeg[v] === 0) q.push(v);
  }
  return head === numCourses;
};

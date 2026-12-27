class Solution {
public:
    bool canFinish(int numCourses, vector<vector<int>>& prerequisites) {
        vector<vector<int>> adj(numCourses);
        vector<int> indeg(numCourses, 0);
        for (const auto& e : prerequisites) { adj[e[1]].push_back(e[0]); indeg[e[0]]++; }
        queue<int> q;
        for (int i = 0; i < numCourses; ++i) if (indeg[i] == 0) q.push(i);
        int done = 0;
        while (!q.empty()) {
            int u = q.front(); q.pop(); ++done;
            for (int v : adj[u]) if (--indeg[v] == 0) q.push(v);
        }
        return done == numCourses;
    }
};

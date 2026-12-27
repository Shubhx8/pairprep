import crypto from "node:crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { DEFAULT_DOCKER_SOCKET_PATH } from "../config.js";
import { HttpDockerClient } from "../dockerClient.js";
import { RunnerExecutor } from "../executor.js";
import { buildFunctionDriver } from "../../../server/dist/judge/driverCodegen.js";

const socketPath = process.env["DOCKER_SOCKET_PATH"] || DEFAULT_DOCKER_SOCKET_PATH;

describe("T22a Single-Container Batch Judge (real Docker)", () => {
  let docker: HttpDockerClient;
  let executor: RunnerExecutor;
  let dockerAvailable = false;

  beforeAll(async () => {
    docker = new HttpDockerClient(socketPath);
    executor = new RunnerExecutor(docker);
    try {
      await docker.ping();
      dockerAvailable = true;
    } catch {
      dockerAvailable = false;
    }
  });

  afterAll(async () => {
    if (!dockerAvailable) return;
    const leftovers = await docker.listLabeledContainers("pairprep=sandbox");
    expect(leftovers).toHaveLength(0);
  });

  it("isolates Python user stdout, ignores fake __PP_R_ lines, catches sys.exit(0), and runs void/TreeNode/ListNode", async () => {
    if (!dockerAvailable) return;
    const nonce = crypto.randomBytes(16).toString("hex");
    const driver = buildFunctionDriver({
      language: "python",
      source: `class Solution:
    def f(self, nums: List[int]) -> List[int]:
        print("hello debug", nums[0])
        print("__PP_R_${nonce}__ " + '{"i":0,"ok":true,"val":[999]}')
        if nums[0] == -1:
            import sys
            sys.exit(0)
        return sorted(nums)
`,
      entrypoint: "f",
      paramMeta: [{ name: "nums", type: "int[]" }],
      returnType: "int[]",
      nonce,
    });

    const res = await executor.judgeBatch({
      runId: "t22a_py_iso",
      language: "python",
      source: "placeholder",
      batchMode: "single_container",
      wrappedSource: driver.wrappedSource,
      driverNonce: nonce,
      compareMode: "exact",
      userLineOffset: driver.userLineOffset,
      userEndLine: driver.userEndLine,
      stopOnFirstFatal: true,
      batchWallTimeMs: 10_000,
      tests: [
        { index: 0, timeLimitMs: 2000, input: "[[3,1,2]]", expected: "[1,2,3]" },
        { index: 1, timeLimitMs: 2000, input: "[[-1,2]]", expected: "[-1,2]" },
        { index: 2, timeLimitMs: 2000, input: "[[5,4]]", expected: "[4,5]" },
      ],
    });

    expect(res.results).toHaveLength(3);
    expect(res.results[0]!.verdict).toBe("Accepted");
    expect(res.results[0]!.userStdout).toContain("hello debug 3");
    expect(res.results[1]!.verdict).toBe("Runtime Error");
    expect(res.results[2]!.verdict).toBe("Accepted");
  }, 30_000);

  it("handles C++20 void + mutateParamIndex, char[][], and async-signal-safe SIGALRM timeout", async () => {
    if (!dockerAvailable) return;
    const nonce = crypto.randomBytes(16).toString("hex");
    const driver = buildFunctionDriver({
      language: "cpp",
      source: `class Solution {
public:
    void flip(vector<vector<char>>& g) {
        if (!g.empty() && !g[0].empty() && g[0][0] == 'Z') {
            while (true) {}
        }
        for (auto& row : g) reverse(row.begin(), row.end());
    }
};`,
      entrypoint: "flip",
      paramMeta: [{ name: "g", type: "char[][]" }],
      returnType: "void",
      mutateParamIndex: 0,
      nonce,
    });

    const res = await executor.judgeBatch({
      runId: "t22a_cpp_sigalrm",
      language: "cpp",
      source: "placeholder",
      batchMode: "single_container",
      wrappedSource: driver.wrappedSource,
      driverNonce: nonce,
      compareMode: "exact",
      userLineOffset: 0,
      userEndLine: 10,
      stopOnFirstFatal: true,
      batchWallTimeMs: 10_000,
      tests: [
        {
          index: 0,
          timeLimitMs: 500,
          input: '[[["a","b"],["c","d"]]]',
          expected: '[["b","a"],["d","c"]]',
        },
        {
          index: 1,
          timeLimitMs: 500,
          input: '[[["Z"]]]',
          expected: '[["Z"]]',
        },
        {
          index: 2,
          timeLimitMs: 500,
          input: '[[["x","y"]]]',
          expected: '[["y","x"]]',
        },
      ],
    });

    expect(res.results[0]!.verdict).toBe("Accepted");
    expect(res.results[1]!.verdict).toBe("Time Limit");
    expect(res.verdictSummary).toBe("Time Limit");
  }, 45_000);

  it("handles JS process.exit containment and ListNode cycle guard", async () => {
    if (!dockerAvailable) return;
    const nonce = crypto.randomBytes(16).toString("hex");
    const driver = buildFunctionDriver({
      language: "javascript",
      source: `var make = function(head) {
  console.log("js dbg");
  if (head && head.val === 9) { head.next = head; return head; }
  if (head && head.val === 8) { process.exit(0); }
  return head;
};`,
      entrypoint: "make",
      paramMeta: [{ name: "head", type: "ListNode" }],
      returnType: "ListNode",
      nonce,
    });

    const res = await executor.judgeBatch({
      runId: "t22a_js_guard",
      language: "javascript",
      source: "placeholder",
      batchMode: "single_container",
      wrappedSource: driver.wrappedSource,
      driverNonce: nonce,
      compareMode: "exact",
      userLineOffset: driver.userLineOffset,
      userEndLine: driver.userEndLine,
      stopOnFirstFatal: true,
      batchWallTimeMs: 10_000,
      tests: [
        { index: 0, timeLimitMs: 2000, input: "[[1,2,3]]", expected: "[1,2,3]" },
        { index: 1, timeLimitMs: 2000, input: "[[9]]", expected: "[9]" },
        { index: 2, timeLimitMs: 2000, input: "[[8]]", expected: "[8]" },
      ],
    });

    expect(res.results[0]!.verdict).toBe("Accepted");
    expect(res.results[0]!.userStdout).toContain("js dbg");
    expect(res.results[1]!.verdict).toBe("Runtime Error");
    expect(res.results[1]!.stderr).toMatch(/cycle/i);
    expect(res.results[2]!.verdict).toBe("Runtime Error");
  }, 30_000);
});

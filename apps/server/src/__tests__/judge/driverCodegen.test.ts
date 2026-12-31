import { describe, it, expect } from "vitest";
import { buildFunctionDriver } from "../../judge/driverCodegen.js";

describe("T22a driverCodegen", () => {
  const nonce = "0123456789abcdef0123456789abcdef";

  it("emits ListNode/TreeNode conditionally only when referenced (Guard #4)", () => {
    for (const language of ["python", "cpp", "javascript"] as const) {
      const plain = buildFunctionDriver({
        language,
        source: "class Solution {}",
        entrypoint: "twoSum",
        paramMeta: [
          { name: "nums", type: "int[]" },
          { name: "target", type: "int" },
        ],
        returnType: "int[]",
        nonce,
      });
      expect(plain.wrappedSource).not.toContain("struct ListNode");
      expect(plain.wrappedSource).not.toContain("class ListNode");
      expect(plain.wrappedSource).not.toContain("struct TreeNode");
      expect(plain.wrappedSource).not.toContain("class TreeNode");

      const withTree = buildFunctionDriver({
        language,
        source: "class Solution {}",
        entrypoint: "invertTree",
        paramMeta: [{ name: "root", type: "TreeNode" }],
        returnType: "TreeNode",
        nonce,
      });
      expect(withTree.wrappedSource).toContain("TreeNode");
      expect(withTree.wrappedSource).not.toContain("ListNode");
    }
  });

  it("uses explicit STL headers, namespace __pp_driver, #line 1, and async-signal-safe SIGALRM _exit(124) in C++20", () => {
    const out = buildFunctionDriver({
      language: "cpp",
      source: "class Solution {\npublic:\n  void rot(vector<vector<char>>& g) {}\n};\n",
      entrypoint: "rot",
      paramMeta: [{ name: "g", type: "char[][]" }],
      returnType: "void",
      mutateParamIndex: 0,
      nonce,
    });
    expect(out.wrappedSource).not.toContain("<bits/stdc++.h>");
    expect(out.wrappedSource).toContain("namespace __pp_driver");
    expect(out.wrappedSource).toContain('#line 1 "solution.cpp"');
    expect(out.wrappedSource).toContain('#line 1 "driver.cpp"');
    expect(out.wrappedSource).toContain("::_exit(124);");
    expect(out.wrappedSource).toContain("setitimer(ITIMER_REAL");
    expect(out.wrappedSource).toContain("to_char_mat");
    expect(out.wrappedSource).toContain("dump_char_mat(__pp_a0)");
    expect(out.userLineOffset).toBe(0);
  });

  it("captures private builtins before user code in Python and JS and computes line offsets", () => {
    const py = buildFunctionDriver({
      language: "python",
      source: "class Solution:\n    def f(self, x):\n        return x\n",
      entrypoint: "f",
      paramMeta: [{ name: "x", type: "int" }],
      returnType: "int",
      nonce,
    });
    expect(py.wrappedSource).toContain("_dumps = __pp_json.dumps");
    expect(py.wrappedSource).toContain("_proto_fd = _os.dup(1)");
    expect(py.userLineOffset).toBeGreaterThan(5);
    expect(py.userEndLine).toBeGreaterThan(py.userLineOffset);

    const js = buildFunctionDriver({
      language: "javascript",
      source: "var f = function(x) { return x; };",
      entrypoint: "f",
      paramMeta: [{ name: "x", type: "int" }],
      returnType: "int",
      nonce,
    });
    expect(js.wrappedSource).toContain("const __ppStringify = JSON.stringify;");
    expect(js.wrappedSource).toContain("const __ppHrtime = process.hrtime.bigint");
    expect(js.userLineOffset).toBeGreaterThan(3);
  });

  it("handles [None] tree input, sanitizes NaN/Inf in Python, and validates entrypoint/nonce/mutateParamIndex", () => {
    const pyTree = buildFunctionDriver({
      language: "python",
      source: "class Solution:\n    def f(self, root):\n        return root\n",
      entrypoint: "f",
      paramMeta: [{ name: "root", type: "TreeNode" }],
      returnType: "TreeNode",
      nonce,
    });
    expect(pyTree.wrappedSource).toContain("if not arr or arr[0] is None:");
    expect(pyTree.wrappedSource).toContain("allow_nan=False");
    expect(pyTree.wrappedSource).toContain("_sanitize_json(_val)");
    expect(pyTree.wrappedSource).toContain("import math as __pp_math");
    expect(pyTree.wrappedSource).toContain("_isnan = __pp_math.isnan");
    expect(pyTree.wrappedSource).toContain("_isinf = __pp_math.isinf");

    expect(() =>
      buildFunctionDriver({
        language: "python",
        source: "class Solution: pass",
        entrypoint: "bad;entrypoint()",
        paramMeta: [{ name: "x", type: "int" }],
        returnType: "int",
        nonce,
      })
    ).toThrow(/Invalid driver entrypoint/);

    expect(() =>
      buildFunctionDriver({
        language: "javascript",
        source: "function f(x) { return x; }",
        entrypoint: "f",
        paramMeta: [{ name: "x", type: "int" }],
        returnType: "int",
        nonce: "NOT_HEX!",
      })
    ).toThrow(/Invalid driver nonce/);

    expect(() =>
      buildFunctionDriver({
        language: "cpp",
        source: "class Solution {};",
        entrypoint: "rot",
        paramMeta: [{ name: "g", type: "char[][]" }],
        returnType: "void",
        mutateParamIndex: 1,
        nonce,
      })
    ).toThrow(/mutateParamIndex/);
  });

  it("emits vector<vector<string>> / to_string_mat / dump_string_mat for string[][] in C++20", () => {
    const cpp = buildFunctionDriver({
      language: "cpp",
      source:
        "class Solution {\npublic:\n  vector<vector<string>> group(vector<string>& strs) { return {}; }\n};\n",
      entrypoint: "group",
      paramMeta: [{ name: "strs", type: "string[]" }],
      returnType: "string[][]",
      nonce,
    });
    expect(cpp.wrappedSource).toContain("to_string_mat");
    expect(cpp.wrappedSource).toContain("dump_string_mat(__pp_ret)");

    const cppIn = buildFunctionDriver({
      language: "cpp",
      source:
        "class Solution {\npublic:\n  int count(vector<vector<string>>& groups) { return groups.size(); }\n};\n",
      entrypoint: "count",
      paramMeta: [{ name: "groups", type: "string[][]" }],
      returnType: "int",
      nonce,
    });
    expect(cppIn.wrappedSource).toContain(
      "vector<vector<string>> __pp_a0 = __pp_driver::to_string_mat("
    );
  });

  it("emits C++20 type, parse, and dump helpers for every JudgeValueType and rejects void parameter", () => {
    const allParamTypes = [
      "int",
      "long",
      "double",
      "bool",
      "string",
      "int[]",
      "string[]",
      "string[][]",
      "int[][]",
      "char[][]",
      "ListNode",
      "TreeNode",
    ] as const;

    for (const t of allParamTypes) {
      const out = buildFunctionDriver({
        language: "cpp",
        source: "class Solution {};",
        entrypoint: "solve",
        paramMeta: [{ name: "x", type: t }],
        returnType: t,
        nonce,
      });
      expect(out.wrappedSource).toContain("__pp_driver::to_");
      expect(out.wrappedSource).toContain("__pp_driver::dump_");
    }

    const voidRet = buildFunctionDriver({
      language: "cpp",
      source: "class Solution {};",
      entrypoint: "solve",
      paramMeta: [{ name: "x", type: "int" }],
      returnType: "void",
      mutateParamIndex: 0,
      nonce,
    });
    expect(voidRet.wrappedSource).toContain("dump_int(__pp_a0)");

    expect(() =>
      buildFunctionDriver({
        language: "cpp",
        source: "class Solution {};",
        entrypoint: "solve",
        paramMeta: [{ name: "x", type: "void" as unknown as "int" }],
        returnType: "void",
        mutateParamIndex: 0,
        nonce,
      })
    ).toThrow(/void cannot be parsed as a parameter/);
  });
});

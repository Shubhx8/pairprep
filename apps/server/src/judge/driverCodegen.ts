import {
  BATCH_USER_STDOUT_TOTAL_MAX_BYTES,
  JUDGE_TREE_LIST_MAX_NODES,
  SAMPLE_RUN_USER_STDOUT_MAX_BYTES,
  type JudgeValueType,
  type ProblemParamMeta,
} from "@pairprep/shared/judge";
import type { ExecutionLanguage } from "@pairprep/shared";

export interface BuildDriverInput {
  readonly language: ExecutionLanguage;
  readonly source: string;
  readonly entrypoint: string;
  readonly paramMeta: readonly ProblemParamMeta[];
  readonly returnType: JudgeValueType;
  readonly mutateParamIndex?: number;
  readonly nonce: string;
}

export interface BuildDriverOutput {
  readonly wrappedSource: string;
  readonly userLineOffset: number;
  readonly userEndLine: number;
  readonly nonce: string;
}

function usesType(
  paramMeta: readonly ProblemParamMeta[],
  returnType: JudgeValueType,
  target: "ListNode" | "TreeNode"
): boolean {
  return returnType === target || paramMeta.some((p) => p.type === target);
}

function countLines(text: string): number {
  if (text.length === 0) return 0;
  let count = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count++;
  }
  return count;
}

/**
 * Generates server-side hidden driver wrappers for Python, C++20, and JavaScript.
 *
 * Security & correctness guarantees (T22a Rev 2 + Guards #1, #4):
 * - Expected outputs NEVER enter any container or driver code.
 * - Conditional ListNode/TreeNode definitions emitted ONLY when referenced.
 * - User stdout isolated from protocol framing (4 KiB/case, 64 KiB/batch total).
 * - Private builtin references captured before user code executes.
 * - C++20 uses explicit ~26 DSA STL headers (no <bits/stdc++.h>), namespace __pp_driver,
 *   #line 1 "solution.cpp", and async-signal-safe SIGALRM handler calling ONLY _exit(124).
 */
export function buildFunctionDriver(input: BuildDriverInput): BuildDriverOutput {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(input.entrypoint)) {
    throw new Error(`Invalid driver entrypoint: ${input.entrypoint}`);
  }
  if (!/^[a-f0-9]{16,64}$/.test(input.nonce)) {
    throw new Error("Invalid driver nonce: must be 16-64 lowercase hex characters");
  }
  if (input.returnType === "void") {
    if (
      input.mutateParamIndex === undefined ||
      !Number.isInteger(input.mutateParamIndex) ||
      input.mutateParamIndex < 0 ||
      input.mutateParamIndex >= input.paramMeta.length
    ) {
      throw new Error(
        "mutateParamIndex must reference a valid paramMeta index when returnType is void"
      );
    }
  }

  const needsListNode = usesType(input.paramMeta, input.returnType, "ListNode");
  const needsTreeNode = usesType(input.paramMeta, input.returnType, "TreeNode");

  if (input.language === "python") {
    return buildPythonDriver(input, needsListNode, needsTreeNode);
  }
  if (input.language === "javascript") {
    return buildJavaScriptDriver(input, needsListNode, needsTreeNode);
  }
  return buildCppDriver(input, needsListNode, needsTreeNode);
}

function buildPythonDriver(
  input: BuildDriverInput,
  needsListNode: boolean,
  needsTreeNode: boolean
): BuildDriverOutput {
  const listNodeDefs = needsListNode
    ? `
class ListNode:
    def __init__(self, val=0, next=None):
        self.val = val
        self.next = next

def __pp_build_list(arr):
    if not arr:
        return None
    dummy = ListNode(0)
    cur = dummy
    for v in arr:
        cur.next = ListNode(v)
        cur = cur.next
    return dummy.next

def __pp_dump_list(head):
    out = []
    seen = set()
    cur = head
    while cur is not None:
        cid = id(cur)
        if cid in seen or len(out) >= ${JUDGE_TREE_LIST_MAX_NODES}:
            raise ValueError("ListNode cycle or size limit exceeded")
        seen.add(cid)
        out.append(cur.val)
        cur = cur.next
    return out
`
    : "";

  const treeNodeDefs = needsTreeNode
    ? `
class TreeNode:
    def __init__(self, val=0, left=None, right=None):
        self.val = val
        self.left = left
        self.right = right

def __pp_build_tree(arr):
    if not arr or arr[0] is None:
        return None
    root = TreeNode(arr[0])
    q = collections.deque([root])
    idx = 1
    n = len(arr)
    while q and idx < n:
        node = q.popleft()
        if idx < n and arr[idx] is not None:
            node.left = TreeNode(arr[idx])
            q.append(node.left)
        idx += 1
        if idx < n and arr[idx] is not None:
            node.right = TreeNode(arr[idx])
            q.append(node.right)
        idx += 1
    return root

def __pp_dump_tree(root):
    if root is None:
        return []
    out = []
    seen = set()
    q = collections.deque([root])
    while q:
        if len(out) >= ${JUDGE_TREE_LIST_MAX_NODES}:
            raise ValueError("TreeNode cycle or size limit exceeded")
        node = q.popleft()
        if node is None:
            out.append(None)
            continue
        nid = id(node)
        if nid in seen:
            raise ValueError("TreeNode cycle detected")
        seen.add(nid)
        out.append(node.val)
        q.append(node.left)
        q.append(node.right)
    while out and out[-1] is None:
        out.pop()
    return out
`
    : "";

  const preamble = `import collections
import functools
import heapq
import itertools
import json as __pp_json
import math
import math as __pp_math
import os as __pp_os
import re
import signal as __pp_signal
import sys as __pp_sys
import time as __pp_time
import traceback as __pp_tb
from bisect import bisect_left, bisect_right
from typing import Any, Dict, List, Optional, Set, Tuple
${listNodeDefs}${treeNodeDefs}`;

  // userLineOffset = 0-based count of lines before user code line 1
  const userLineOffset = countLines(preamble);
  const userSource = input.source.endsWith("\n") ? input.source : `${input.source}\n`;
  const userEndLine = userLineOffset + countLines(input.source);

  const convertArgsLines = input.paramMeta
    .map((p, idx) => {
      if (p.type === "ListNode")
        return `            __pp_a${idx} = __pp_build_list(__pp_raw_args[${idx}])`;
      if (p.type === "TreeNode")
        return `            __pp_a${idx} = __pp_build_tree(__pp_raw_args[${idx}])`;
      return `            __pp_a${idx} = __pp_raw_args[${idx}]`;
    })
    .join("\n");
  const argVars = input.paramMeta.map((_, idx) => `__pp_a${idx}`).join(", ");
  const effectiveReturnType =
    input.returnType === "void" && input.mutateParamIndex !== undefined
      ? input.paramMeta[input.mutateParamIndex]!.type
      : input.returnType;
  const resultExpr =
    input.returnType === "void" && input.mutateParamIndex !== undefined
      ? `__pp_a${input.mutateParamIndex}`
      : "__pp_ret";
  const serializeExpr =
    effectiveReturnType === "ListNode"
      ? `__pp_dump_list(${resultExpr})`
      : effectiveReturnType === "TreeNode"
        ? `__pp_dump_tree(${resultExpr})`
        : resultExpr;

  const epilogue = `
def __pp_main():
    _dumps = __pp_json.dumps
    _loads = __pp_json.loads
    _isnan = __pp_math.isnan
    _isinf = __pp_math.isinf
    _os = __pp_os
    _sys = __pp_sys
    _perf = __pp_time.perf_counter
    _signal = __pp_signal

    def _sanitize_json(_v):
        if isinstance(_v, float):
            return None if (_isnan(_v) or _isinf(_v)) else _v
        if isinstance(_v, list):
            return [_sanitize_json(_x) for _x in _v]
        if isinstance(_v, tuple):
            return [_sanitize_json(_x) for _x in _v]
        if isinstance(_v, dict):
            return {_k: _sanitize_json(_x) for _k, _x in _v.items()}
        return _v
    _proto_fd = _os.dup(1)
    _proto = _os.fdopen(_proto_fd, "w", encoding="utf-8", buffering=1)
    _nonce = ${JSON.stringify(input.nonce)}
    _start_prefix = "__PP_S_" + _nonce + "__ "
    _res_prefix = "__PP_R_" + _nonce + "__ "
    _user_path = "/tmp/pp_u_" + _nonce + ".txt"
    _user_fd = _os.open(_user_path, _os.O_RDWR | _os.O_CREAT | _os.O_TRUNC, 0o600)
    _total_stdout = 0
    _per_case_cap = ${SAMPLE_RUN_USER_STDOUT_MAX_BYTES}
    _batch_cap = ${BATCH_USER_STDOUT_TOTAL_MAX_BYTES}

    class _PPTimeout(BaseException):
        pass

    def _on_alarm(_signum, _frame):
        raise _PPTimeout()

    _signal.signal(_signal.SIGALRM, _on_alarm)

    with open("/work/meta.json", "r", encoding="utf-8") as _mf:
        _meta = _loads(_mf.read())
    _stop_fatal = bool(_meta.get("stopOnFirstFatal", True))

    with open("/work/tests.jsonl", "r", encoding="utf-8") as _tf:
        _lines = _tf.readlines()

    _saved_stdout_obj = _sys.stdout
    for _line in _lines:
        _line = _line.strip()
        if not _line:
            continue
        _tc = _loads(_line)
        _idx = _tc["i"]
        _raw_args = _tc["args"]
        _limit_sec = max(0.25, float(_tc.get("timeLimitMs", 2000)) / 1000.0)

        _proto.write(_start_prefix + str(_idx) + "\\n")
        _proto.flush()

        _os.ftruncate(_user_fd, 0)
        _os.lseek(_user_fd, 0, _os.SEEK_SET)
        _sys.stdout.flush()
        _os.dup2(_user_fd, 1)
        _sys.stdout = _os.fdopen(_os.dup(_user_fd), "w", encoding="utf-8")

        _ok = False
        _timeout = False
        _val = None
        _err = ""
        _t0 = _perf()
        try:
            __pp_raw_args = _raw_args
${convertArgsLines}
            _signal.setitimer(_signal.ITIMER_REAL, _limit_sec)
            _sol = Solution()
            __pp_ret = _sol.${input.entrypoint}(${argVars})
            _signal.setitimer(_signal.ITIMER_REAL, 0)
            _val = ${serializeExpr}
            _ok = True
        except _PPTimeout:
            _signal.setitimer(_signal.ITIMER_REAL, 0)
            _timeout = True
            _err = "Time Limit Exceeded"
        except BaseException as _exc:
            _signal.setitimer(_signal.ITIMER_REAL, 0)
            _err = "".join(__pp_tb.format_exception_only(type(_exc), _exc)).strip()
            if type(_exc).__name__ != "SystemExit":
                _tb_str = __pp_tb.format_exc()
                _err = _tb_str[-1500:]
        finally:
            _signal.setitimer(_signal.ITIMER_REAL, 0)
            _ms = (_perf() - _t0) * 1000.0
            try:
                _sys.stdout.flush()
                _sys.stdout.close()
            except BaseException:
                pass
            _sys.stdout = _saved_stdout_obj
            _os.dup2(_proto_fd, 1)

        _u_stdout = ""
        _u_trunc = False
        try:
            _size = _os.fstat(_user_fd).st_size
            _allowed = min(_per_case_cap, max(0, _batch_cap - _total_stdout))
            if _size > _allowed:
                _u_trunc = True
            if _allowed > 0 and _size > 0:
                _os.lseek(_user_fd, 0, _os.SEEK_SET)
                _chunk = _os.read(_user_fd, _allowed)
                _total_stdout += len(_chunk)
                _u_stdout = _chunk.decode("utf-8", errors="replace")
        except BaseException:
            pass

        _frame = {
            "i": _idx,
            "ok": _ok,
            "stdout": _u_stdout,
            "stdoutTruncated": _u_trunc,
            "ms": round(_ms, 3),
        }
        if _ok:
            _frame["val"] = _sanitize_json(_val)
        elif _timeout:
            _frame["timeout"] = True
            _frame["err"] = _err
        else:
            _frame["err"] = _err

        _proto.write(_res_prefix + _dumps(_frame, separators=(",", ":"), allow_nan=False) + "\\n")
        _proto.flush()

        if _timeout and _stop_fatal:
            break

    try:
        _os.close(_user_fd)
        _os.unlink(_user_path)
    except BaseException:
        pass

if __name__ == "__main__":
    __pp_main()
`;

  return {
    wrappedSource: `${preamble}\n${userSource}${epilogue}`,
    userLineOffset,
    userEndLine,
    nonce: input.nonce,
  };
}

function buildJavaScriptDriver(
  input: BuildDriverInput,
  needsListNode: boolean,
  needsTreeNode: boolean
): BuildDriverOutput {
  const listNodeDefs = needsListNode
    ? `
function ListNode(val, next) {
  this.val = val === undefined ? 0 : val;
  this.next = next === undefined ? null : next;
}
function __ppBuildList(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return null;
  const dummy = new ListNode(0);
  let cur = dummy;
  for (let i = 0; i < arr.length; i++) {
    cur.next = new ListNode(arr[i]);
    cur = cur.next;
  }
  return dummy.next;
}
function __ppDumpList(head) {
  const out = [];
  const seen = new Set();
  let cur = head;
  while (cur !== null && cur !== undefined) {
    if (seen.has(cur) || out.length >= ${JUDGE_TREE_LIST_MAX_NODES}) {
      throw new Error("ListNode cycle or size limit exceeded");
    }
    seen.add(cur);
    out.push(cur.val);
    cur = cur.next;
  }
  return out;
}
`
    : "";

  const treeNodeDefs = needsTreeNode
    ? `
function TreeNode(val, left, right) {
  this.val = val === undefined ? 0 : val;
  this.left = left === undefined ? null : left;
  this.right = right === undefined ? null : right;
}
function __ppBuildTree(arr) {
  if (!Array.isArray(arr) || arr.length === 0 || arr[0] === null) return null;
  const root = new TreeNode(arr[0]);
  const q = [root];
  let qHead = 0;
  let idx = 1;
  while (qHead < q.length && idx < arr.length) {
    const node = q[qHead++];
    if (idx < arr.length && arr[idx] !== null) {
      node.left = new TreeNode(arr[idx]);
      q.push(node.left);
    }
    idx++;
    if (idx < arr.length && arr[idx] !== null) {
      node.right = new TreeNode(arr[idx]);
      q.push(node.right);
    }
    idx++;
  }
  return root;
}
function __ppDumpTree(root) {
  if (root === null || root === undefined) return [];
  const out = [];
  const seen = new Set();
  const q = [root];
  let qHead = 0;
  while (qHead < q.length) {
    if (out.length >= ${JUDGE_TREE_LIST_MAX_NODES}) {
      throw new Error("TreeNode cycle or size limit exceeded");
    }
    const node = q[qHead++];
    if (node === null || node === undefined) {
      out.push(null);
      continue;
    }
    if (seen.has(node)) {
      throw new Error("TreeNode cycle detected");
    }
    seen.add(node);
    out.push(node.val);
    q.push(node.left);
    q.push(node.right);
  }
  while (out.length > 0 && out[out.length - 1] === null) out.pop();
  return out;
}
`
    : "";

  const preamble = `"use strict";
const __ppFs = require("node:fs");
const __ppStringify = JSON.stringify;
const __ppParse = JSON.parse;
const __ppHrtime = process.hrtime.bigint.bind(process.hrtime);
const __ppRealWrite = process.stdout.write.bind(process.stdout);
const __ppRealExit = process.exit.bind(process);
const __ppExitSentinel = Symbol("pp_exit");
${listNodeDefs}${treeNodeDefs}`;

  const userLineOffset = countLines(preamble);
  const userSource = input.source.endsWith("\n") ? input.source : `${input.source}\n`;
  const userEndLine = userLineOffset + countLines(input.source);

  const convertArgsLines = input.paramMeta
    .map((p, idx) => {
      if (p.type === "ListNode")
        return `      const __ppA${idx} = __ppBuildList(tc.args[${idx}]);`;
      if (p.type === "TreeNode")
        return `      const __ppA${idx} = __ppBuildTree(tc.args[${idx}]);`;
      return `      const __ppA${idx} = tc.args[${idx}];`;
    })
    .join("\n");
  const argVars = input.paramMeta.map((_, idx) => `__ppA${idx}`).join(", ");
  const effectiveReturnType =
    input.returnType === "void" && input.mutateParamIndex !== undefined
      ? input.paramMeta[input.mutateParamIndex]!.type
      : input.returnType;
  const resultExpr =
    input.returnType === "void" && input.mutateParamIndex !== undefined
      ? `__ppA${input.mutateParamIndex}`
      : "__ppRet";
  const serializeExpr =
    effectiveReturnType === "ListNode"
      ? `__ppDumpList(${resultExpr})`
      : effectiveReturnType === "TreeNode"
        ? `__ppDumpTree(${resultExpr})`
        : resultExpr;

  const epilogue = `
(function __ppMain() {
  const _nonce = ${JSON.stringify(input.nonce)};
  const _startPrefix = "__PP_S_" + _nonce + "__ ";
  const _resPrefix = "__PP_R_" + _nonce + "__ ";
  const _perCaseCap = ${SAMPLE_RUN_USER_STDOUT_MAX_BYTES};
  const _batchCap = ${BATCH_USER_STDOUT_TOTAL_MAX_BYTES};
  let _totalStdout = 0;

  const _rawLines = __ppFs.readFileSync("/work/tests.jsonl", "utf8").split("\\n");
  const _origStdoutWrite = process.stdout.write;
  const _origExit = process.exit;

  const _fn =
    typeof ${input.entrypoint} === "function"
      ? ${input.entrypoint}
      : typeof Solution === "function" &&
          Solution.prototype &&
          typeof Solution.prototype.${input.entrypoint} === "function"
        ? (...args) => new Solution().${input.entrypoint}(...args)
        : null;

  for (let li = 0; li < _rawLines.length; li++) {
    const raw = _rawLines[li].trim();
    if (!raw) continue;
    const tc = __ppParse(raw);
    const idx = tc.i;
    __ppRealWrite(_startPrefix + idx + "\\n");

    const _bufs = [];
    let _caseBytes = 0;
    let _uTrunc = false;

    process.stdout.write = (chunk, encoding, cb) => {
      const buf = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(String(chunk), typeof encoding === "string" ? encoding : "utf8");
      const allowed = Math.min(_perCaseCap - _caseBytes, _batchCap - _totalStdout);
      if (allowed <= 0) {
        _uTrunc = true;
      } else if (buf.length > allowed) {
        _bufs.push(buf.subarray(0, allowed));
        _caseBytes += allowed;
        _totalStdout += allowed;
        _uTrunc = true;
      } else {
        _bufs.push(buf);
        _caseBytes += buf.length;
        _totalStdout += buf.length;
      }
      if (typeof encoding === "function") encoding();
      else if (typeof cb === "function") cb();
      return true;
    };

    process.exit = (code) => {
      const err = new Error("Process exited with code " + String(code ?? 0));
      err.__ppExitCode = code ?? 0;
      throw err;
    };

    let _ok = false;
    let _val;
    let _err = "";
    const _t0 = __ppHrtime();
    try {
      if (!_fn) {
        throw new Error("Entrypoint function ${input.entrypoint} not found");
      }
${convertArgsLines}
      const __ppRet = _fn(${argVars});
      _val = ${serializeExpr};
      _ok = true;
    } catch (e) {
      _err = e && e.stack ? String(e.stack).slice(0, 1500) : String(e);
    } finally {
      process.stdout.write = _origStdoutWrite;
      process.exit = _origExit;
    }
    const _ms = Number(__ppHrtime() - _t0) / 1e6;
    const _uStdout = _bufs.length > 0 ? Buffer.concat(_bufs).toString("utf8") : "";

    const _frame = _ok
      ? { i: idx, ok: true, val: _val, stdout: _uStdout, stdoutTruncated: _uTrunc, ms: Math.round(_ms * 1000) / 1000 }
      : { i: idx, ok: false, err: _err, stdout: _uStdout, stdoutTruncated: _uTrunc, ms: Math.round(_ms * 1000) / 1000 };
    __ppRealWrite(_resPrefix + __ppStringify(_frame) + "\\n");
  }
  void __ppExitSentinel;
  void __ppRealExit;
})();
`;

  return {
    wrappedSource: `${preamble}\n${userSource}${epilogue}`,
    userLineOffset,
    userEndLine,
    nonce: input.nonce,
  };
}

function cppTypeFor(type: JudgeValueType): string {
  switch (type) {
    case "void":
      return "void";
    case "int":
      return "int";
    case "long":
      return "long long";
    case "double":
      return "double";
    case "bool":
      return "bool";
    case "string":
      return "string";
    case "int[]":
      return "vector<int>";
    case "string[]":
      return "vector<string>";
    case "string[][]":
      return "vector<vector<string>>";
    case "int[][]":
      return "vector<vector<int>>";
    case "char[][]":
      return "vector<vector<char>>";
    case "ListNode":
      return "ListNode*";
    case "TreeNode":
      return "TreeNode*";
  }
}

function cppParseExpr(type: JudgeValueType, jExpr: string): string {
  switch (type) {
    case "int":
      return `__pp_driver::to_int(${jExpr})`;
    case "long":
      return `__pp_driver::to_long(${jExpr})`;
    case "double":
      return `__pp_driver::to_double(${jExpr})`;
    case "bool":
      return `__pp_driver::to_bool(${jExpr})`;
    case "string":
      return `__pp_driver::to_string(${jExpr})`;
    case "int[]":
      return `__pp_driver::to_int_vec(${jExpr})`;
    case "string[]":
      return `__pp_driver::to_string_vec(${jExpr})`;
    case "string[][]":
      return `__pp_driver::to_string_mat(${jExpr})`;
    case "int[][]":
      return `__pp_driver::to_int_mat(${jExpr})`;
    case "char[][]":
      return `__pp_driver::to_char_mat(${jExpr})`;
    case "ListNode":
      return `__pp_driver::to_list(${jExpr})`;
    case "TreeNode":
      return `__pp_driver::to_tree(${jExpr})`;
    case "void":
      throw new Error("void cannot be parsed as a parameter");
  }
}

function cppDumpExpr(type: JudgeValueType, vExpr: string): string {
  switch (type) {
    case "int":
      return `__pp_driver::dump_int(${vExpr})`;
    case "long":
      return `__pp_driver::dump_long(${vExpr})`;
    case "double":
      return `__pp_driver::dump_double(${vExpr})`;
    case "bool":
      return `__pp_driver::dump_bool(${vExpr})`;
    case "string":
      return `__pp_driver::dump_string(${vExpr})`;
    case "int[]":
      return `__pp_driver::dump_int_vec(${vExpr})`;
    case "string[]":
      return `__pp_driver::dump_string_vec(${vExpr})`;
    case "string[][]":
      return `__pp_driver::dump_string_mat(${vExpr})`;
    case "int[][]":
      return `__pp_driver::dump_int_mat(${vExpr})`;
    case "char[][]":
      return `__pp_driver::dump_char_mat(${vExpr})`;
    case "ListNode":
      return `__pp_driver::dump_list(${vExpr})`;
    case "TreeNode":
      return `__pp_driver::dump_tree(${vExpr})`;
    case "void":
      return `"null"`;
  }
}

function buildCppDriver(
  input: BuildDriverInput,
  needsListNode: boolean,
  needsTreeNode: boolean
): BuildDriverOutput {
  const listNodeStruct = needsListNode
    ? `
struct ListNode {
    int val;
    ListNode *next;
    ListNode() : val(0), next(nullptr) {}
    ListNode(int x) : val(x), next(nullptr) {}
    ListNode(int x, ListNode *next) : val(x), next(next) {}
};
`
    : "";

  const treeNodeStruct = needsTreeNode
    ? `
struct TreeNode {
    int val;
    TreeNode *left;
    TreeNode *right;
    TreeNode() : val(0), left(nullptr), right(nullptr) {}
    TreeNode(int x) : val(x), left(nullptr), right(nullptr) {}
    TreeNode(int x, TreeNode *left, TreeNode *right) : val(x), left(left), right(right) {}
};
`
    : "";

  const listHelpers = needsListNode
    ? `
static ListNode* to_list(const Json& j) {
    if (j.kind != Json::ARRAY || j.arr.empty()) return nullptr;
    ListNode dummy(0);
    ListNode* cur = &dummy;
    for (const auto& el : j.arr) {
        cur->next = new ListNode(to_int(el));
        cur = cur->next;
    }
    return dummy.next;
}
static string dump_list(ListNode* head) {
    string s = "[";
    unordered_set<uintptr_t> seen;
    size_t count = 0;
    for (ListNode* cur = head; cur != nullptr; cur = cur->next) {
        uintptr_t addr = reinterpret_cast<uintptr_t>(cur);
        if (seen.count(addr) || count >= ${JUDGE_TREE_LIST_MAX_NODES}) {
            throw Err{"ListNode cycle or size limit exceeded"};
        }
        seen.insert(addr);
        if (count > 0) s.push_back(',');
        s += ::std::to_string(cur->val);
        count++;
    }
    s.push_back(']');
    return s;
}
`
    : "";

  const treeHelpers = needsTreeNode
    ? `
static TreeNode* to_tree(const Json& j) {
    if (j.kind != Json::ARRAY || j.arr.empty() || j.arr[0].kind == Json::NULL_V) return nullptr;
    TreeNode* root = new TreeNode(to_int(j.arr[0]));
    queue<TreeNode*> q;
    q.push(root);
    size_t idx = 1;
    while (!q.empty() && idx < j.arr.size()) {
        TreeNode* node = q.front();
        q.pop();
        if (idx < j.arr.size() && j.arr[idx].kind != Json::NULL_V) {
            node->left = new TreeNode(to_int(j.arr[idx]));
            q.push(node->left);
        }
        idx++;
        if (idx < j.arr.size() && j.arr[idx].kind != Json::NULL_V) {
            node->right = new TreeNode(to_int(j.arr[idx]));
            q.push(node->right);
        }
        idx++;
    }
    return root;
}
static string dump_tree(TreeNode* root) {
    if (!root) return "[]";
    vector<pair<bool, int>> out;
    unordered_set<uintptr_t> seen;
    queue<TreeNode*> q;
    q.push(root);
    while (!q.empty()) {
        if (out.size() >= ${JUDGE_TREE_LIST_MAX_NODES}) {
            throw Err{"TreeNode cycle or size limit exceeded"};
        }
        TreeNode* node = q.front();
        q.pop();
        if (!node) {
            out.push_back({false, 0});
            continue;
        }
        uintptr_t addr = reinterpret_cast<uintptr_t>(node);
        if (seen.count(addr)) {
            throw Err{"TreeNode cycle detected"};
        }
        seen.insert(addr);
        out.push_back({true, node->val});
        q.push(node->left);
        q.push(node->right);
    }
    while (!out.empty() && !out.back().first) out.pop_back();
    string s = "[";
    for (size_t i = 0; i < out.size(); i++) {
        if (i > 0) s.push_back(',');
        if (out[i].first) s += ::std::to_string(out[i].second);
        else s += "null";
    }
    s.push_back(']');
    return s;
}
`
    : "";

  const paramDecls = input.paramMeta
    .map(
      (p, idx) =>
        `            ${cppTypeFor(p.type)} __pp_a${idx} = ${cppParseExpr(p.type, `(*__pp_args)[${idx}]`)};`
    )
    .join("\n");
  const argVars = input.paramMeta.map((_, idx) => `__pp_a${idx}`).join(", ");
  const effectiveReturnType =
    input.returnType === "void" && input.mutateParamIndex !== undefined
      ? input.paramMeta[input.mutateParamIndex]!.type
      : input.returnType;
  const invokeBlock =
    input.returnType === "void" && input.mutateParamIndex !== undefined
      ? `            __pp_sol.${input.entrypoint}(${argVars});\n            __pp_val_json = ${cppDumpExpr(effectiveReturnType, `__pp_a${input.mutateParamIndex}`)};`
      : `            auto __pp_ret = __pp_sol.${input.entrypoint}(${argVars});\n            __pp_val_json = ${cppDumpExpr(effectiveReturnType, "__pp_ret")};`;

  // Lean DSA STL headers (zero <bits/stdc++.h>, no <chrono>/<optional>/<fstream>/<sstream>/<iomanip>)
  const preamble = `#include <algorithm>
#include <climits>
#include <cmath>
#include <csignal>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <deque>
#include <fcntl.h>
#include <iostream>
#include <map>
#include <queue>
#include <set>
#include <stack>
#include <string>
#include <sys/stat.h>
#include <sys/time.h>
#include <unistd.h>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

using namespace std;
${listNodeStruct}${treeNodeStruct}
#line 1 "solution.cpp"
`;

  const userSource = input.source.endsWith("\n") ? input.source : `${input.source}\n`;

  const epilogue = `#line 1 "driver.cpp"
namespace __pp_driver {

struct Err { string msg; };

struct Json {
    enum Kind { NULL_V, BOOL_V, NUM_V, STR_V, ARRAY, OBJECT } kind = NULL_V;
    bool b = false;
    double num = 0.0;
    long long ll = 0;
    bool is_int = false;
    string str;
    vector<Json> arr;
    map<string, Json> obj;
};

struct Parser {
    const string& s;
    size_t p = 0;
    void ws() { while (p < s.size() && (s[p] == ' ' || s[p] == '\\t' || s[p] == '\\r' || s[p] == '\\n')) p++; }
    string parse_str() {
        p++; // skip '"'
        string out;
        while (p < s.size()) {
            char c = s[p++];
            if (c == '"') return out;
            if (c == '\\\\') {
                if (p >= s.size()) throw Err{"bad escape"};
                char e = s[p++];
                switch (e) {
                    case '"': out.push_back('"'); break;
                    case '\\\\': out.push_back('\\\\'); break;
                    case '/': out.push_back('/'); break;
                    case 'b': out.push_back('\\b'); break;
                    case 'f': out.push_back('\\f'); break;
                    case 'n': out.push_back('\\n'); break;
                    case 'r': out.push_back('\\r'); break;
                    case 't': out.push_back('\\t'); break;
                    case 'u': {
                        if (p + 4 > s.size()) throw Err{"bad unicode escape"};
                        unsigned code = 0;
                        for (int i = 0; i < 4; i++) {
                            char h = s[p++];
                            code <<= 4;
                            if (h >= '0' && h <= '9') code |= (h - '0');
                            else if (h >= 'a' && h <= 'f') code |= (h - 'a' + 10);
                            else if (h >= 'A' && h <= 'F') code |= (h - 'A' + 10);
                        }
                        if (code <= 0x7F) out.push_back(static_cast<char>(code));
                        else if (code <= 0x7FF) {
                            out.push_back(static_cast<char>(0xC0 | (code >> 6)));
                            out.push_back(static_cast<char>(0x80 | (code & 0x3F)));
                        } else {
                            out.push_back(static_cast<char>(0xE0 | (code >> 12)));
                            out.push_back(static_cast<char>(0x80 | ((code >> 6) & 0x3F)));
                            out.push_back(static_cast<char>(0x80 | (code & 0x3F)));
                        }
                        break;
                    }
                    default: out.push_back(e); break;
                }
            } else {
                out.push_back(c);
            }
        }
        throw Err{"unterminated string"};
    }
    Json parse_val() {
        ws();
        if (p >= s.size()) throw Err{"unexpected eof"};
        char c = s[p];
        Json j;
        if (c == 'n') { p += 4; j.kind = Json::NULL_V; return j; }
        if (c == 't') { p += 4; j.kind = Json::BOOL_V; j.b = true; return j; }
        if (c == 'f') { p += 5; j.kind = Json::BOOL_V; j.b = false; return j; }
        if (c == '"') { j.kind = Json::STR_V; j.str = parse_str(); return j; }
        if (c == '[') {
            p++;
            j.kind = Json::ARRAY;
            ws();
            if (p < s.size() && s[p] == ']') { p++; return j; }
            while (true) {
                j.arr.push_back(parse_val());
                ws();
                if (p < s.size() && s[p] == ',') { p++; continue; }
                if (p < s.size() && s[p] == ']') { p++; return j; }
                throw Err{"expected , or ]"};
            }
        }
        if (c == '{') {
            p++;
            j.kind = Json::OBJECT;
            ws();
            if (p < s.size() && s[p] == '}') { p++; return j; }
            while (true) {
                ws();
                string key = parse_str();
                ws();
                if (p >= s.size() || s[p] != ':') throw Err{"expected :"};
                p++;
                j.obj[key] = parse_val();
                ws();
                if (p < s.size() && s[p] == ',') { p++; continue; }
                if (p < s.size() && s[p] == '}') { p++; return j; }
                throw Err{"expected , or }"};
            }
        }
        size_t start = p;
        bool is_float = false;
        if (s[p] == '-') p++;
        while (p < s.size() && isdigit(static_cast<unsigned char>(s[p]))) p++;
        if (p < s.size() && s[p] == '.') { is_float = true; p++; while (p < s.size() && isdigit(static_cast<unsigned char>(s[p]))) p++; }
        if (p < s.size() && (s[p] == 'e' || s[p] == 'E')) { is_float = true; p++; if (p < s.size() && (s[p] == '+' || s[p] == '-')) p++; while (p < s.size() && isdigit(static_cast<unsigned char>(s[p]))) p++; }
        string tok = s.substr(start, p - start);
        j.kind = Json::NUM_V;
        if (!is_float) {
            j.is_int = true;
            j.ll = stoll(tok);
            j.num = static_cast<double>(j.ll);
        } else {
            j.num = stod(tok);
        }
        return j;
    }
};

static int to_int(const Json& j) { return j.is_int ? static_cast<int>(j.ll) : static_cast<int>(j.num); }
static long long to_long(const Json& j) { return j.is_int ? j.ll : static_cast<long long>(j.num); }
static double to_double(const Json& j) { return j.num; }
static bool to_bool(const Json& j) { return j.b; }
static string to_string(const Json& j) { return j.str; }
static vector<int> to_int_vec(const Json& j) {
    vector<int> out; out.reserve(j.arr.size());
    for (const auto& el : j.arr) out.push_back(to_int(el));
    return out;
}
static vector<string> to_string_vec(const Json& j) {
    vector<string> out; out.reserve(j.arr.size());
    for (const auto& el : j.arr) out.push_back(el.str);
    return out;
}
static vector<vector<string>> to_string_mat(const Json& j) {
    vector<vector<string>> out; out.reserve(j.arr.size());
    for (const auto& row : j.arr) out.push_back(to_string_vec(row));
    return out;
}
static vector<vector<int>> to_int_mat(const Json& j) {
    vector<vector<int>> out; out.reserve(j.arr.size());
    for (const auto& row : j.arr) out.push_back(to_int_vec(row));
    return out;
}
static vector<vector<char>> to_char_mat(const Json& j) {
    vector<vector<char>> out; out.reserve(j.arr.size());
    for (const auto& row : j.arr) {
        vector<char> r; r.reserve(row.arr.size());
        for (const auto& cell : row.arr) {
            if (cell.kind != Json::STR_V || cell.str.size() != 1) {
                throw Err{"char[][] element must be a 1-char string"};
            }
            r.push_back(cell.str[0]);
        }
        out.push_back(move(r));
    }
    return out;
}

static string escape_str(const string& in) {
    string out = "\\"";
    for (unsigned char c : in) {
        switch (c) {
            case '"': out += "\\\\\\""; break;
            case '\\\\': out += "\\\\\\\\"; break;
            case '\\b': out += "\\\\b"; break;
            case '\\f': out += "\\\\f"; break;
            case '\\n': out += "\\\\n"; break;
            case '\\r': out += "\\\\r"; break;
            case '\\t': out += "\\\\t"; break;
            default:
                if (c < 0x20) {
                    static const char hex[] = "0123456789abcdef";
                    out += "\\\\u00";
                    out.push_back(hex[(c >> 4) & 0xF]);
                    out.push_back(hex[c & 0xF]);
                } else {
                    out.push_back(static_cast<char>(c));
                }
        }
    }
    out.push_back('"');
    return out;
}

static string dump_int(int v) { return ::std::to_string(v); }
static string dump_long(long long v) { return ::std::to_string(v); }
static string dump_double(double v) {
    if (!isfinite(v)) return "null";
    char buf[64];
    snprintf(buf, sizeof(buf), "%.15g", v);
    return string(buf);
}
static string dump_bool(bool v) { return v ? "true" : "false"; }
static string dump_string(const string& v) { return escape_str(v); }
static string dump_int_vec(const vector<int>& v) {
    string s = "[";
    for (size_t i = 0; i < v.size(); i++) { if (i > 0) s.push_back(','); s += ::std::to_string(v[i]); }
    s.push_back(']'); return s;
}
static string dump_string_vec(const vector<string>& v) {
    string s = "[";
    for (size_t i = 0; i < v.size(); i++) { if (i > 0) s.push_back(','); s += escape_str(v[i]); }
    s.push_back(']'); return s;
}
static string dump_string_mat(const vector<vector<string>>& m) {
    string s = "[";
    for (size_t i = 0; i < m.size(); i++) { if (i > 0) s.push_back(','); s += dump_string_vec(m[i]); }
    s.push_back(']'); return s;
}
static string dump_int_mat(const vector<vector<int>>& m) {
    string s = "[";
    for (size_t i = 0; i < m.size(); i++) { if (i > 0) s.push_back(','); s += dump_int_vec(m[i]); }
    s.push_back(']'); return s;
}
static string dump_char_mat(const vector<vector<char>>& m) {
    string s = "[";
    for (size_t i = 0; i < m.size(); i++) {
        if (i > 0) s.push_back(',');
        s.push_back('[');
        for (size_t j = 0; j < m[i].size(); j++) {
            if (j > 0) s.push_back(',');
            string ch(1, m[i][j]);
            s += escape_str(ch);
        }
        s.push_back(']');
    }
    s.push_back(']'); return s;
}
${listHelpers}${treeHelpers}
static void write_all(int fd, const string& data) {
    size_t off = 0;
    while (off < data.size()) {
        ssize_t n = ::write(fd, data.data() + off, data.size() - off);
        if (n <= 0) break;
        off += static_cast<size_t>(n);
    }
}

// Guard #1: 100% async-signal-safe SIGALRM handler (ONLY _exit(124))
static void on_sigalrm(int) {
    ::_exit(124);
}

static void arm_timer_ms(long long ms) {
    struct itimerval it;
    memset(&it, 0, sizeof(it));
    long long clamped = ms < 250 ? 250 : ms;
    it.it_value.tv_sec = clamped / 1000;
    it.it_value.tv_usec = (clamped % 1000) * 1000;
    ::setitimer(ITIMER_REAL, &it, nullptr);
}

static void disarm_timer() {
    struct itimerval it;
    memset(&it, 0, sizeof(it));
    ::setitimer(ITIMER_REAL, &it, nullptr);
}

} // namespace __pp_driver

int main() {
    const int proto_fd = ::dup(STDOUT_FILENO);
    const string nonce = ${JSON.stringify(input.nonce)};
    const string start_prefix = "__PP_S_" + nonce + "__ ";
    const string res_prefix = "__PP_R_" + nonce + "__ ";
    const string user_path = "/tmp/pp_u_" + nonce + ".txt";
    const int user_fd = ::open(user_path.c_str(), O_RDWR | O_CREAT | O_TRUNC, 0600);
    const size_t per_case_cap = ${SAMPLE_RUN_USER_STDOUT_MAX_BYTES};
    const size_t batch_cap = ${BATCH_USER_STDOUT_TOTAL_MAX_BYTES};
    size_t total_stdout = 0;

    struct sigaction sa;
    memset(&sa, 0, sizeof(sa));
    sa.sa_handler = __pp_driver::on_sigalrm;
    sigemptyset(&sa.sa_mask);
    sa.sa_flags = 0;
    ::sigaction(SIGALRM, &sa, nullptr);

    int tf = ::open("/work/tests.jsonl", O_RDONLY);
    string all_lines;
    if (tf >= 0) {
        char rbuf[8192];
        ssize_t n;
        while ((n = ::read(tf, rbuf, sizeof(rbuf))) > 0) {
            all_lines.append(rbuf, static_cast<size_t>(n));
        }
        ::close(tf);
    }
    size_t pos = 0;
    while (pos < all_lines.size()) {
        size_t nl = all_lines.find('\\n', pos);
        string line = nl == string::npos ? all_lines.substr(pos) : all_lines.substr(pos, nl - pos);
        pos = nl == string::npos ? all_lines.size() : nl + 1;
        if (line.empty()) continue;
        __pp_driver::Parser parser{line, 0};
        __pp_driver::Json tc = parser.parse_val();
        int idx = __pp_driver::to_int(tc.obj["i"]);
        long long limit_ms = tc.obj.count("timeLimitMs") ? __pp_driver::to_long(tc.obj["timeLimitMs"]) : 2000;
        const auto* __pp_args = &tc.obj["args"].arr;

        __pp_driver::write_all(proto_fd, start_prefix + to_string(idx) + "\\n");

        ::fflush(stdout);
        cout.flush();
        ::ftruncate(user_fd, 0);
        ::lseek(user_fd, 0, SEEK_SET);
        ::dup2(user_fd, STDOUT_FILENO);

        bool ok = false;
        string __pp_val_json = "null";
        string err_msg;
        struct timespec ts0{}, ts1{};
        ::clock_gettime(CLOCK_MONOTONIC, &ts0);
        try {
${paramDecls}
            __pp_driver::arm_timer_ms(limit_ms);
            Solution __pp_sol;
${invokeBlock}
            __pp_driver::disarm_timer();
            ok = true;
        } catch (const __pp_driver::Err& ex) {
            __pp_driver::disarm_timer();
            err_msg = ex.msg;
        } catch (const exception& ex) {
            __pp_driver::disarm_timer();
            err_msg = ex.what();
        } catch (...) {
            __pp_driver::disarm_timer();
            err_msg = "Unknown C++ exception";
        }
        ::clock_gettime(CLOCK_MONOTONIC, &ts1);
        double ms = (ts1.tv_sec - ts0.tv_sec) * 1000.0 + (ts1.tv_nsec - ts0.tv_nsec) / 1e6;

        ::fflush(stdout);
        cout.flush();
        ::dup2(proto_fd, STDOUT_FILENO);

        string u_stdout;
        bool u_trunc = false;
        struct stat st;
        if (::fstat(user_fd, &st) == 0 && st.st_size > 0) {
            size_t sz = static_cast<size_t>(st.st_size);
            size_t remaining_batch = total_stdout >= batch_cap ? 0 : (batch_cap - total_stdout);
            size_t allowed = min(per_case_cap, remaining_batch);
            if (sz > allowed) u_trunc = true;
            if (allowed > 0) {
                size_t to_read = min(sz, allowed);
                u_stdout.resize(to_read);
                ::lseek(user_fd, 0, SEEK_SET);
                ssize_t got = ::read(user_fd, u_stdout.data(), to_read);
                if (got > 0) {
                    u_stdout.resize(static_cast<size_t>(got));
                    total_stdout += static_cast<size_t>(got);
                } else {
                    u_stdout.clear();
                }
            }
        }

        char ms_buf[32];
        snprintf(ms_buf, sizeof(ms_buf), "%.3f", ms);
        string frame = res_prefix;
        frame += "{\\"i\\":";
        frame += ::std::to_string(idx);
        frame += ",\\"ok\\":";
        frame += (ok ? "true" : "false");
        if (ok) {
            frame += ",\\"val\\":";
            frame += __pp_val_json;
        } else {
            frame += ",\\"err\\":";
            frame += __pp_driver::escape_str(err_msg.substr(0, 1500));
        }
        frame += ",\\"stdout\\":";
        frame += __pp_driver::escape_str(u_stdout);
        frame += ",\\"stdoutTruncated\\":";
        frame += (u_trunc ? "true" : "false");
        frame += ",\\"ms\\":";
        frame += ms_buf;
        frame += "}\\n";
        __pp_driver::write_all(proto_fd, frame);
    }

    ::close(user_fd);
    ::unlink(user_path.c_str());
    ::close(proto_fd);
    return 0;
}
`;

  return {
    wrappedSource: `${preamble}${userSource}${epilogue}`,
    userLineOffset: 0, // #line 1 "solution.cpp" maps compiler errors natively
    userEndLine: countLines(input.source),
    nonce: input.nonce,
  };
}

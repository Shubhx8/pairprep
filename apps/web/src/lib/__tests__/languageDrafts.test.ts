import { describe, it, expect } from "vitest";
import * as Y from "yjs";
import {
  CODE_TEXT_FIELD_NAME,
  LANGUAGE_SWITCH_ORIGIN,
  ROOM_CONFIG_MAP_NAME,
  buildCodeFieldName,
  readActiveDocCode,
  resolveActiveCodeFieldName,
  switchLanguageInDoc,
} from "../languageDrafts.js";

const TWO_SUM_STARTER = {
  python: "class Solution:\n    def twoSum(self, nums, target):\n        pass\n",
  cpp: "class Solution {\npublic:\n    vector<int> twoSum(vector<int>& nums, int target) {\n        return {};\n    }\n};\n",
  javascript: "function twoSum(nums, target) {\n  return [];\n}\n",
};

describe("languageDrafts — per-language Y.Text buffers & ATTR-1 preservation", () => {
  it("preserves server SYSTEM_ACTOR_ID clientID and multi-peer clientIDs across Python -> C++ -> Python switches", () => {
    const serverDoc = new Y.Doc();
    const aliceDoc = new Y.Doc();
    const bobDoc = new Y.Doc();

    // Server seeds all 3 language buffers with its own clientID (__system__)
    serverDoc.transact(() => {
      serverDoc
        .getText(buildCodeFieldName("prob-two-sum", "python"))
        .insert(0, TWO_SUM_STARTER.python);
      serverDoc
        .getText(buildCodeFieldName("prob-two-sum", "cpp"))
        .insert(0, TWO_SUM_STARTER.cpp);
      serverDoc
        .getText(buildCodeFieldName("prob-two-sum", "javascript"))
        .insert(0, TWO_SUM_STARTER.javascript);
      serverDoc.getMap(ROOM_CONFIG_MAP_NAME).set("language", "python");
    }, "server:problem_change");

    const syncDocs = () => {
      const s = Y.encodeStateAsUpdate(serverDoc);
      const a = Y.encodeStateAsUpdate(aliceDoc);
      const b = Y.encodeStateAsUpdate(bobDoc);
      Y.applyUpdate(aliceDoc, s);
      Y.applyUpdate(bobDoc, s);
      Y.applyUpdate(serverDoc, a);
      Y.applyUpdate(bobDoc, a);
      Y.applyUpdate(serverDoc, b);
      Y.applyUpdate(aliceDoc, b);
    };
    syncDocs();

    // Alice and Bob each append a line in Python
    const pyField = buildCodeFieldName("prob-two-sum", "python");
    aliceDoc.getText(pyField).insert(aliceDoc.getText(pyField).length, "# alice\n");
    bobDoc.getText(pyField).insert(bobDoc.getText(pyField).length, "# bob\n");
    syncDocs();

    // Capture exact origins before switching languages
    const captureClients = (ytext: Y.Text): number[] => {
      const ids: number[] = [];
      let item = (
        ytext as unknown as {
          _start: { deleted: boolean; id: { client: number }; right: unknown } | null;
        }
      )._start;
      while (item) {
        if (!item.deleted) ids.push(item.id.client);
        item = item.right as typeof item;
      }
      return Array.from(new Set(ids));
    };

    const expectedClients = [serverDoc.clientID, aliceDoc.clientID, bobDoc.clientID].sort(
      (a, b) => a - b
    );
    const pyClientsBefore = captureClients(aliceDoc.getText(pyField));
    expect([...pyClientsBefore].sort((a, b) => a - b)).toEqual(expectedClients);

    // Switch Python -> C++ (non-destructive metadata update only)
    let originSeen: unknown = null;
    aliceDoc.on("afterTransaction", (tr) => {
      if (tr.origin === LANGUAGE_SWITCH_ORIGIN) originSeen = tr.origin;
    });
    switchLanguageInDoc({
      doc: aliceDoc,
      prevLang: "python",
      nextLang: "cpp",
      problemId: "prob-two-sum",
    });
    syncDocs();
    expect(originSeen).toBe(LANGUAGE_SWITCH_ORIGIN);
    expect(bobDoc.getMap(ROOM_CONFIG_MAP_NAME).get("language")).toBe("cpp");

    // C++ buffer still belongs strictly to serverDoc.clientID (Starter!)
    const cppField = buildCodeFieldName("prob-two-sum", "cpp");
    expect(readActiveDocCode(bobDoc, "prob-two-sum", "cpp")).toBe(TWO_SUM_STARTER.cpp);
    expect(captureClients(bobDoc.getText(cppField))).toEqual([serverDoc.clientID]);

    // Switch back C++ -> Python: BOTH Starter and Alice/Bob clientIDs are 100% intact
    switchLanguageInDoc({
      doc: aliceDoc,
      prevLang: "cpp",
      nextLang: "python",
      problemId: "prob-two-sum",
    });
    syncDocs();

    expect(readActiveDocCode(bobDoc, "prob-two-sum", "python")).toContain("# alice\n");
    expect(readActiveDocCode(bobDoc, "prob-two-sum", "python")).toContain("# bob\n");
    expect([...captureClients(bobDoc.getText(pyField))].sort((a, b) => a - b)).toEqual(
      expectedClients
    );

    serverDoc.destroy();
    aliceDoc.destroy();
    bobDoc.destroy();
  });

  it("keeps legacy doc.getText('code') rooms working and isolates new languages on switch", () => {
    const doc = new Y.Doc();
    doc.getText(CODE_TEXT_FIELD_NAME).insert(0, "print('legacy')\n");

    expect(resolveActiveCodeFieldName(doc, null, "python")).toBe(CODE_TEXT_FIELD_NAME);
    expect(readActiveDocCode(doc, null, "python")).toBe("print('legacy')\n");

    // First switch away records legacyCodeLang="python" without mutating legacy text
    switchLanguageInDoc({ doc, prevLang: "python", nextLang: "cpp", problemId: null });
    expect(doc.getMap(ROOM_CONFIG_MAP_NAME).get("legacyCodeLang")).toBe("python");
    expect(resolveActiveCodeFieldName(doc, null, "cpp")).toBe(
      buildCodeFieldName(null, "cpp")
    );
    expect(readActiveDocCode(doc, null, "cpp")).toBe("");

    // Switching back returns the untouched legacy buffer
    switchLanguageInDoc({ doc, prevLang: "cpp", nextLang: "python", problemId: null });
    expect(resolveActiveCodeFieldName(doc, null, "python")).toBe(CODE_TEXT_FIELD_NAME);
    expect(readActiveDocCode(doc, null, "python")).toBe("print('legacy')\n");

    doc.destroy();
  });

  it("isolates freeform room buffers per language", () => {
    const doc = new Y.Doc();
    doc.getText(buildCodeFieldName(null, "python")).insert(0, "x = 1\n");
    doc.getText(buildCodeFieldName(null, "cpp")).insert(0, "int x = 1;\n");

    expect(readActiveDocCode(doc, null, "python")).toBe("x = 1\n");
    expect(readActiveDocCode(doc, null, "cpp")).toBe("int x = 1;\n");
    expect(readActiveDocCode(doc, null, "javascript")).toBe("");

    doc.destroy();
  });
});

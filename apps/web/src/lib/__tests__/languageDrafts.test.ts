import { describe, it, expect } from "vitest";
import * as Y from "yjs";
import {
  LANGUAGE_DRAFTS_MAP_NAME,
  ROOM_CONFIG_MAP_NAME,
  CODE_TEXT_FIELD_NAME,
  LANGUAGE_SWITCH_ORIGIN,
  swapLanguageCodeInDoc,
} from "../languageDrafts.js";

const TWO_SUM_STARTER = {
  python: "class Solution:\n    def twoSum(self, nums, target):\n        pass\n",
  cpp: "class Solution {\npublic:\n    vector<int> twoSum(vector<int>& nums, int target) {\n        return {};\n    }\n};\n",
  javascript: "function twoSum(nums, target) {\n  return [];\n}\n",
};

const VALID_PARENS_STARTER = {
  python: "class Solution:\n    def isValid(self, s):\n        return False\n",
  cpp: "class Solution {\npublic:\n    bool isValid(string s) {\n        return false;\n    }\n};\n",
  javascript: "function isValid(s) {\n  return false;\n}\n",
};

describe("languageDrafts — swapLanguageCodeInDoc", () => {
  it("switches untouched Python starter (including trailing newline/CRLF) to C++ starter without saving a draft", () => {
    const doc = new Y.Doc();
    doc
      .getText(CODE_TEXT_FIELD_NAME)
      .insert(0, TWO_SUM_STARTER.python.replace(/\n/g, "\r\n") + "\n  \n");

    const result = swapLanguageCodeInDoc({
      doc,
      prevLang: "python",
      nextLang: "cpp",
      problemId: "prob-two-sum",
      starterCode: TWO_SUM_STARTER,
    });

    expect(result.savedPrevDraft).toBe(false);
    expect(doc.getText(CODE_TEXT_FIELD_NAME).toString()).toBe(TWO_SUM_STARTER.cpp);
    expect(doc.getMap(LANGUAGE_DRAFTS_MAP_NAME).has("prob-two-sum:python")).toBe(false);
    expect(doc.getMap(ROOM_CONFIG_MAP_NAME).get("language")).toBe("cpp");

    doc.destroy();
  });

  it("saves modified Python code, loads C++ starter, and restores exact Python edit on switch back", () => {
    const doc = new Y.Doc();
    const customPython =
      "class Solution:\n    def twoSum(self, nums, target):\n        seen = {}\n        return [0, 1]\n";
    doc.getText(CODE_TEXT_FIELD_NAME).insert(0, customPython);

    const toCpp = swapLanguageCodeInDoc({
      doc,
      prevLang: "python",
      nextLang: "cpp",
      problemId: "prob-two-sum",
      starterCode: TWO_SUM_STARTER,
    });
    expect(toCpp.savedPrevDraft).toBe(true);
    expect(doc.getText(CODE_TEXT_FIELD_NAME).toString()).toBe(TWO_SUM_STARTER.cpp);
    expect(doc.getMap(LANGUAGE_DRAFTS_MAP_NAME).get("prob-two-sum:python")).toBe(
      customPython
    );

    const toPy = swapLanguageCodeInDoc({
      doc,
      prevLang: "cpp",
      nextLang: "python",
      problemId: "prob-two-sum",
      starterCode: TWO_SUM_STARTER,
    });
    expect(toPy.savedPrevDraft).toBe(false);
    expect(doc.getText(CODE_TEXT_FIELD_NAME).toString()).toBe(customPython);
    expect(doc.getMap(LANGUAGE_DRAFTS_MAP_NAME).has("prob-two-sum:cpp")).toBe(false);
    expect(doc.getMap(ROOM_CONFIG_MAP_NAME).get("language")).toBe("python");

    doc.destroy();
  });

  it("scopes drafts per problemId so switching to a different problem never leaks drafts", () => {
    const doc = new Y.Doc();
    const twoSumPyEdit = "# my custom two sum python solution\nprint(42)\n";
    doc.getText(CODE_TEXT_FIELD_NAME).insert(0, twoSumPyEdit);

    swapLanguageCodeInDoc({
      doc,
      prevLang: "python",
      nextLang: "cpp",
      problemId: "prob-two-sum",
      starterCode: TWO_SUM_STARTER,
    });

    // Simulate room switching to Valid Parentheses (server resets code to valid-parens C++ starter)
    doc.transact(() => {
      const yText = doc.getText(CODE_TEXT_FIELD_NAME);
      yText.delete(0, yText.length);
      yText.insert(0, VALID_PARENS_STARTER.cpp);
    });

    swapLanguageCodeInDoc({
      doc,
      prevLang: "cpp",
      nextLang: "python",
      problemId: "prob-valid-parens",
      starterCode: VALID_PARENS_STARTER,
    });

    expect(doc.getText(CODE_TEXT_FIELD_NAME).toString()).toBe(
      VALID_PARENS_STARTER.python
    );
    expect(doc.getMap(LANGUAGE_DRAFTS_MAP_NAME).get("prob-two-sum:python")).toBe(
      twoSumPyEdit
    );

    doc.destroy();
  });

  it("handles freeform rooms, missing starter keys, and unloaded starterCode safely", () => {
    const doc = new Y.Doc();
    doc.getText(CODE_TEXT_FIELD_NAME).insert(0, "print('hello')");

    // Freeform room (no problem attached): saves Python draft, loads "" for C++
    swapLanguageCodeInDoc({
      doc,
      prevLang: "python",
      nextLang: "cpp",
      problemId: null,
      starterCode: null,
    });
    expect(doc.getText(CODE_TEXT_FIELD_NAME).toString()).toBe("");
    expect(doc.getMap(LANGUAGE_DRAFTS_MAP_NAME).get("freeform:python")).toBe(
      "print('hello')"
    );

    // Switch back restores freeform Python draft
    swapLanguageCodeInDoc({
      doc,
      prevLang: "cpp",
      nextLang: "python",
      problemId: null,
      starterCode: null,
    });
    expect(doc.getText(CODE_TEXT_FIELD_NAME).toString()).toBe("print('hello')");

    // Missing target language key falls back cleanly to ""
    swapLanguageCodeInDoc({
      doc,
      prevLang: "python",
      nextLang: "javascript",
      problemId: "prob-partial",
      starterCode: { python: "pass" },
    });
    expect(doc.getText(CODE_TEXT_FIELD_NAME).toString()).toBe("");

    // Attached problem whose starterCode hasn't loaded yet: changes language only, preserves text
    doc.getText(CODE_TEXT_FIELD_NAME).insert(0, "existing code");
    swapLanguageCodeInDoc({
      doc,
      prevLang: "javascript",
      nextLang: "cpp",
      problemId: "prob-loading",
      starterCode: null,
    });
    expect(doc.getText(CODE_TEXT_FIELD_NAME).toString()).toBe("existing code");
    expect(doc.getMap(ROOM_CONFIG_MAP_NAME).get("language")).toBe("cpp");

    doc.destroy();
  });

  it("emits a single atomic Yjs update so peers receive exact starter swap with zero duplication", () => {
    const hostDoc = new Y.Doc();
    const peerDoc = new Y.Doc();
    hostDoc.getText(CODE_TEXT_FIELD_NAME).insert(0, TWO_SUM_STARTER.python);
    Y.applyUpdate(peerDoc, Y.encodeStateAsUpdate(hostDoc));

    const updates: Array<{ update: Uint8Array; origin: unknown }> = [];
    hostDoc.on("update", (update: Uint8Array, origin: unknown) => {
      updates.push({ update, origin });
    });

    swapLanguageCodeInDoc({
      doc: hostDoc,
      prevLang: "python",
      nextLang: "cpp",
      problemId: "prob-two-sum",
      starterCode: TWO_SUM_STARTER,
    });

    expect(updates).toHaveLength(1);
    expect(updates[0]!.origin).toBe(LANGUAGE_SWITCH_ORIGIN);

    // Peer applies the single CRDT update — exact C++ starter, zero duplication
    Y.applyUpdate(peerDoc, updates[0]!.update, "remote");
    expect(peerDoc.getText(CODE_TEXT_FIELD_NAME).toString()).toBe(TWO_SUM_STARTER.cpp);
    expect(peerDoc.getMap(ROOM_CONFIG_MAP_NAME).get("language")).toBe("cpp");

    hostDoc.destroy();
    peerDoc.destroy();
  });
});

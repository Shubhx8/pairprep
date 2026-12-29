import { describe, it, expect } from "vitest";
import * as Y from "yjs";
import {
  buildCodeFieldName,
  getSystemClientIdsFromDoc,
  resolveActiveCodeFieldName,
  seedAllProblemStarterBuffers,
} from "../../sync/codeFields.js";
import { extractCanonicalDocText } from "../../sync/persistence.js";

describe("codeFields — per-language Y.Text buffers", () => {
  const starter = {
    python: "class Solution:\n    pass\n",
    cpp: "class Solution {\n};\n",
    javascript: "function solve() {}\n",
  };

  it("seeds all 3 language buffers with the server clientID and records systemClientIds", () => {
    const doc = new Y.Doc();
    seedAllProblemStarterBuffers(doc, "prob-1", starter, "python");

    expect(doc.getText(buildCodeFieldName("prob-1", "python")).toString()).toBe(
      starter.python
    );
    expect(doc.getText(buildCodeFieldName("prob-1", "cpp")).toString()).toBe(starter.cpp);
    expect(doc.getText(buildCodeFieldName("prob-1", "javascript")).toString()).toBe(
      starter.javascript
    );
    expect(getSystemClientIdsFromDoc(doc)).toEqual([doc.clientID]);
    expect(extractCanonicalDocText(doc)).toBe(starter.python);

    doc.getMap("roomConfig").set("language", "cpp");
    expect(extractCanonicalDocText(doc)).toBe(starter.cpp);

    doc.destroy();
  });

  it("falls back cleanly to legacy doc.getText('code') and respects legacyCodeLang", () => {
    const doc = new Y.Doc();
    doc.getText("code").insert(0, "print('legacy')\n");

    expect(resolveActiveCodeFieldName(doc, null, "python")).toBe("code");
    expect(extractCanonicalDocText(doc, null, "python")).toBe("print('legacy')\n");

    doc.getMap("roomConfig").set("legacyCodeLang", "python");
    doc.getMap("roomConfig").set("language", "cpp");
    expect(resolveActiveCodeFieldName(doc, null, "cpp")).toBe("code:freeform:cpp");
    expect(extractCanonicalDocText(doc, null, "cpp")).toBe("");
    expect(resolveActiveCodeFieldName(doc, null, "python")).toBe("code");

    doc.destroy();
  });
});

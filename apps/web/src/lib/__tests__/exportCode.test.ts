import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  buildExportFilename,
  downloadCodeFile,
  LANGUAGE_EXTENSIONS,
} from "../exportCode.js";

describe("exportCode", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("maps every supported language to the expected extension", () => {
    expect(LANGUAGE_EXTENSIONS.python).toBe("py");
    expect(LANGUAGE_EXTENSIONS.cpp).toBe("cpp");
    expect(LANGUAGE_EXTENSIONS.javascript).toBe("js");

    expect(buildExportFilename("Two Sum Practice", "python")).toBe("Two-Sum-Practice.py");
    expect(buildExportFilename("Two Sum Practice", "cpp")).toBe("Two-Sum-Practice.cpp");
    expect(buildExportFilename("Two Sum Practice", "javascript")).toBe(
      "Two-Sum-Practice.js"
    );
  });

  it("sanitizes unsafe characters, empty titles, and Windows reserved filenames", () => {
    expect(buildExportFilename("   ", "python")).toBe("pairprep-code.py");
    expect(buildExportFilename("///...***", "cpp")).toBe("pairprep-code.cpp");
    expect(buildExportFilename("CON", "python")).toBe("CON-code.py");
    expect(buildExportFilename("nul", "javascript")).toBe("nul-code.js");
    expect(buildExportFilename("COM1", "cpp")).toBe("COM1-code.cpp");
  });

  it("triggers anchor download and revokes ObjectURL after 1000ms", () => {
    const createObjectURL = vi.fn(() => "blob:pairprep-test");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });

    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    const filename = downloadCodeFile("print('hi')", "Binary Search", "python");

    expect(filename).toBe("Binary-Search.py");
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:pairprep-test");
  });
});

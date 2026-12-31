import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { AppErrorBoundary } from "../components/AppErrorBoundary.js";
import {
  reportClientError,
  resetErrorReporterForTests,
} from "../observability/errorReporter.js";

function CrashComponent({ err }: { err: Error }): never {
  throw err;
}

describe("OBS-2 — AppErrorBoundary & Option B errorReporter", () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204 });

  beforeEach(() => {
    resetErrorReporterForTests();
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    window.sessionStorage.clear();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders accessible fallback and sends scrubbed keepalive fetch with CSRF header", () => {
    render(
      <AppErrorBoundary>
        <CrashComponent err={new Error("Boom on /s/SECRET_TOKEN_XYZ")} />
      </AppErrorBoundary>
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("Something went wrong")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload page" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to home" })).toHaveAttribute("href", "/");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/v1/telemetry/client-error");
    expect(init.method).toBe("POST");
    expect(init.keepalive).toBe(true);
    expect(init.headers["X-Requested-With"]).toBe("pairprep");
    expect(init.body).not.toContain("SECRET_TOKEN_XYZ");
    expect(init.body).toContain("/s/[REDACTED]");
  });

  it("detects ChunkLoadError and shows calm Go to home immediately on repeat crash within 10s", () => {
    window.sessionStorage.setItem("pairprep:error_reload_at", String(Date.now()));
    const chunkErr = new Error("Failed to fetch dynamically imported module");
    render(
      <AppErrorBoundary>
        <CrashComponent err={chunkErr} />
      </AppErrorBoundary>
    );

    expect(
      screen.getByText("A new version of PairPrep is available")
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reload page" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to home" })).toBeInTheDocument();
  });

  it("handles empty message, ignores Script error. & extensions, and caps at 5 reports/session", () => {
    reportClientError({ kind: "error", name: "EmptyMsgError", message: "" });
    reportClientError({ kind: "error", name: "Error", message: "Script error." });
    reportClientError({
      kind: "error",
      name: "Error",
      message: "ext crash",
      stack: "at fn (chrome-extension://abcdef/content.js:1:1)",
    });
    reportClientError({
      kind: "error",
      name: "Error",
      message: "POST /api/v1/telemetry/client-error failed",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body).message).toBe("EmptyMsgError");

    for (let i = 0; i < 8; i++) {
      reportClientError({ kind: "error", name: "Err", message: `unique-${i}` });
    }
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});

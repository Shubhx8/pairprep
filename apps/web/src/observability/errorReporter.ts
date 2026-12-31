export type ClientErrorKind = "error" | "unhandledrejection" | "react_boundary";

export interface ClientErrorReport {
  kind: ClientErrorKind;
  name: string;
  message: string;
  stack?: string;
  route?: string;
  componentStack?: string;
}

const TELEMETRY_ENDPOINT = "/api/v1/telemetry/client-error";
const MAX_REPORTS_PER_SESSION = 5;
const MAX_DEDUPE_KEYS = 20;

let installed = false;
let sessionReportCount = 0;
const seenFingerprints = new Set<string>();

function scrubClientText(raw: string): string {
  return raw
    .replace(/(\/api\/v1\/rooms\/)[^/\s?#"'`),;]+/gi, "$1:slug")
    .replace(/(\/api\/v1\/share\/)[^/\s?#"'`),;]+/gi, "$1:token")
    .replace(/(\/r\/)[^/\s?#"'`),;]+/gi, "$1[REDACTED]")
    .replace(/(\/s\/)[^/\s?#"'`),;]+/gi, "$1[REDACTED]")
    .replace(/([?&](?:share|token|code|state|sid)=)[^&\s#"'`),;]+/gi, "$1[REDACTED]");
}

function getSafeRoute(): string {
  if (typeof window === "undefined") return "/";
  return scrubClientText(window.location.pathname || "/").slice(0, 200);
}

function isExtensionOrIgnored(
  filename?: string,
  message?: string,
  stack?: string
): boolean {
  const msg = message ?? "";
  if (msg === "Script error." || msg === "Script error") return true;
  const hay = `${filename ?? ""}\n${stack ?? ""}`;
  if (
    /chrome-extension:\/\/|moz-extension:\/\/|safari-extension:\/\/|safari-web-extension:\/\//i.test(
      hay
    )
  ) {
    return true;
  }
  if (hay.includes(TELEMETRY_ENDPOINT) || msg.includes(TELEMETRY_ENDPOINT)) {
    return true;
  }
  return false;
}

function normalizeRejectionReason(reason: unknown): {
  name: string;
  message: string;
  stack?: string;
} {
  if (reason instanceof Error) {
    const name = (reason.name || "Error").trim().slice(0, 80);
    const message = (reason.message || name || "Unknown error").trim().slice(0, 500);
    return {
      name,
      message,
      ...(typeof reason.stack === "string" ? { stack: reason.stack } : {}),
    };
  }
  if (typeof reason === "string") {
    return {
      name: "UnhandledRejection",
      message: (reason.trim() || "UnhandledRejection").slice(0, 500),
    };
  }
  if (reason === null || reason === undefined) {
    return {
      name: "UnhandledRejection",
      message: String(reason),
    };
  }
  if (typeof reason === "object") {
    const obj = reason as Record<string, unknown>;
    const name =
      typeof obj["name"] === "string" && obj["name"].trim()
        ? obj["name"].trim().slice(0, 80)
        : "UnhandledRejection";
    const message =
      typeof obj["message"] === "string" && obj["message"].trim()
        ? obj["message"].trim().slice(0, 500)
        : "Non-Error rejection";
    return {
      name,
      message,
      ...(typeof obj["stack"] === "string" ? { stack: obj["stack"] } : {}),
    };
  }
  return { name: "UnhandledRejection", message: String(reason).slice(0, 500) };
}

export function reportClientError(report: ClientErrorReport): void {
  try {
    if (typeof window === "undefined" || typeof fetch !== "function") return;
    if (sessionReportCount >= MAX_REPORTS_PER_SESSION) return;
    if (isExtensionOrIgnored(undefined, report.message, report.stack)) return;

    const name = (report.name || "Error").trim().slice(0, 80) || "Error";
    const message =
      scrubClientText((report.message || name || "Unknown error").trim()).slice(0, 500) ||
      "Unknown error";
    const route = scrubClientText(report.route || getSafeRoute()).slice(0, 200);
    const fingerprint = `${report.kind}|${name}|${message.slice(0, 80)}`;
    if (seenFingerprints.has(fingerprint)) return;

    if (seenFingerprints.size >= MAX_DEDUPE_KEYS) {
      const oldest = seenFingerprints.values().next().value;
      if (oldest !== undefined) seenFingerprints.delete(oldest);
    }
    seenFingerprints.add(fingerprint);
    sessionReportCount += 1;

    const payload: Record<string, string> = {
      kind: report.kind,
      name,
      message,
      route,
    };
    if (report.stack) {
      payload["stack"] = scrubClientText(report.stack).slice(0, 4000);
    }
    if (report.componentStack) {
      payload["componentStack"] = scrubClientText(report.componentStack).slice(0, 1500);
    }

    // Use fetch with keepalive (NOT sendBeacon) so custom CSRF header is included.
    void fetch(TELEMETRY_ENDPOINT, {
      method: "POST",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "pairprep",
      },
      body: JSON.stringify(payload),
    }).catch(() => {
      // Silent: never recurse on telemetry failures
    });
  } catch {
    // Silent
  }
}

export function installGlobalErrorReporter(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  window.addEventListener("error", (event: ErrorEvent) => {
    const err = event.error instanceof Error ? event.error : null;
    const rawMsg = err?.message || event.message || err?.name || "Unknown error";
    const stack = err?.stack;
    if (isExtensionOrIgnored(event.filename, rawMsg, stack)) return;

    reportClientError({
      kind: "error",
      name: err?.name || "Error",
      message: rawMsg,
      ...(stack ? { stack } : {}),
      route: getSafeRoute(),
    });
  });

  window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
    const normalized = normalizeRejectionReason(event.reason);
    if (isExtensionOrIgnored(undefined, normalized.message, normalized.stack)) return;

    reportClientError({
      kind: "unhandledrejection",
      name: normalized.name,
      message: normalized.message,
      ...(normalized.stack ? { stack: normalized.stack } : {}),
      route: getSafeRoute(),
    });
  });
}

export function resetErrorReporterForTests(): void {
  sessionReportCount = 0;
  seenFingerprints.clear();
}

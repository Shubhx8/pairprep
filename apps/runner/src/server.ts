import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import {
  RUN_MEMORY_MB,
  RunnerExecuteRequestSchema,
  RunnerHealthResponseSchema,
} from "@pairprep/shared";
import {
  JUDGE_RUNNER_MAX_BODY_BYTES,
  RunnerJudgeRequestSchema,
} from "@pairprep/shared/submissions";
import type { DockerClient } from "./dockerClient.js";
import { RunnerBusyError, type RunnerExecutor } from "./executor.js";

export class PayloadTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Request body exceeded ${maxBytes} bytes`);
    this.name = "PayloadTooLargeError";
  }
}

export function verifyRunnerSecret(
  providedHeader: string | string[] | undefined,
  expectedSecret: string
): boolean {
  if (typeof providedHeader !== "string" || providedHeader.length === 0) {
    return false;
  }
  const providedBuf = Buffer.from(providedHeader, "utf8");
  const expectedBuf = Buffer.from(expectedSecret, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(providedBuf, expectedBuf);
}

async function readBoundedBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const contentLengthHeader = req.headers["content-length"];
    if (typeof contentLengthHeader === "string") {
      const declared = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(declared) && declared > maxBytes) {
        req.resume();
        reject(new PayloadTooLargeError(maxBytes));
        return;
      }
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        settled = true;
        req.destroy();
        reject(new PayloadTooLargeError(maxBytes));
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });

    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Content-Length": String(Buffer.byteLength(body, "utf8")),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

export interface RunnerServerDeps {
  readonly executor: RunnerExecutor;
  readonly docker: Pick<DockerClient, "ping">;
  readonly runnerSecret: string;
  readonly maxBodyBytes: number;
  readonly maxJudgeBodyBytes?: number;
}

export function createRunnerServer(deps: RunnerServerDeps): http.Server {
  return http.createServer((req, res) => {
    void handleRequest(req, res, deps);
  });
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  deps: RunnerServerDeps
): Promise<void> {
  const method = req.method ?? "GET";
  const urlPath = (req.url ?? "/").split("?")[0];

  if (method === "GET" && urlPath === "/healthz") {
    let dockerOk = false;
    try {
      await deps.docker.ping();
      dockerOk = true;
    } catch {
      dockerOk = false;
    }

    const admission = await deps.executor.checkAdmission(RUN_MEMORY_MB);
    const busy = deps.executor.activeRunId !== null || !admission.allowed;
    const status = !dockerOk ? "degraded" : busy ? "busy" : "ok";

    const health = RunnerHealthResponseSchema.parse({
      status,
      busy,
      dockerOk,
      memAvailableMb: admission.memAvailableMb,
      activeRunId: deps.executor.activeRunId,
      uptimeSec: Math.round(process.uptime() * 100) / 100,
    });
    sendJson(res, 200, health);
    return;
  }

  if (method === "POST" && urlPath === "/execute") {
    if (!verifyRunnerSecret(req.headers["x-runner-secret"], deps.runnerSecret)) {
      sendJson(res, 401, {
        error: {
          code: "UNAUTHORIZED",
          message: "Invalid or missing X-Runner-Secret header",
        },
      });
      return;
    }

    let rawBody: string;
    try {
      rawBody = await readBoundedBody(req, deps.maxBodyBytes);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendJson(res, 413, {
          error: {
            code: "PAYLOAD_TOO_LARGE",
            message: err.message,
          },
        });
        return;
      }
      sendJson(res, 400, {
        error: {
          code: "BAD_REQUEST",
          message: "Failed to read request body",
        },
      });
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      sendJson(res, 400, {
        error: {
          code: "INVALID_JSON",
          message: "Request body is not valid JSON",
        },
      });
      return;
    }

    const validated = RunnerExecuteRequestSchema.safeParse(parsedJson);
    if (!validated.success) {
      sendJson(res, 400, {
        error: {
          code: "VALIDATION_ERROR",
          message: validated.error.issues[0]?.message ?? "Invalid execution payload",
        },
      });
      return;
    }

    try {
      const result = await deps.executor.execute(validated.data);
      sendJson(res, 200, result);
      return;
    } catch (err) {
      if (err instanceof RunnerBusyError) {
        sendJson(res, 503, {
          error: {
            code: err.code,
            message: err.message,
          },
        });
        return;
      }
      sendJson(res, 500, {
        error: {
          code: "RUNNER_INTERNAL_ERROR",
          message: err instanceof Error ? err.message : "Runner execution failure",
        },
      });
      return;
    }
  }

  if (method === "POST" && urlPath === "/judge") {
    if (!verifyRunnerSecret(req.headers["x-runner-secret"], deps.runnerSecret)) {
      sendJson(res, 401, {
        error: {
          code: "UNAUTHORIZED",
          message: "Invalid or missing X-Runner-Secret header",
        },
      });
      return;
    }

    // Reject before reading up to 1.5 MiB body to protect the 64 MiB V8 heap budget.
    if (deps.executor.isBusy) {
      req.resume();
      sendJson(res, 503, {
        error: {
          code: "RUNNER_BUSY",
          message: `Runner already executing run ${deps.executor.activeRunId ?? "active"}`,
        },
      });
      return;
    }

    const maxJudgeBytes = deps.maxJudgeBodyBytes ?? JUDGE_RUNNER_MAX_BODY_BYTES;
    let rawBody: string;
    try {
      rawBody = await readBoundedBody(req, maxJudgeBytes);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendJson(res, 413, {
          error: {
            code: "PAYLOAD_TOO_LARGE",
            message: err.message,
          },
        });
        return;
      }
      sendJson(res, 400, {
        error: {
          code: "BAD_REQUEST",
          message: "Failed to read request body",
        },
      });
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      sendJson(res, 400, {
        error: {
          code: "INVALID_JSON",
          message: "Request body is not valid JSON",
        },
      });
      return;
    }

    const validated = RunnerJudgeRequestSchema.safeParse(parsedJson);
    if (!validated.success) {
      sendJson(res, 400, {
        error: {
          code: "VALIDATION_ERROR",
          message: validated.error.issues[0]?.message ?? "Invalid judge payload",
        },
      });
      return;
    }

    // Abort strictly on res "close" when response has NOT finished (Node 22 emits req "close"
    // as soon as POST body finishes reading while res is still open).
    const abortController = new AbortController();
    const onResClose = () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    res.once("close", onResClose);

    try {
      const result = await deps.executor.judgeBatch(validated.data, {
        signal: abortController.signal,
      });
      if (!res.writableEnded && !res.destroyed) {
        sendJson(res, 200, result);
      }
      return;
    } catch (err) {
      if (res.writableEnded || res.destroyed) {
        return;
      }
      if (err instanceof RunnerBusyError) {
        sendJson(res, 503, {
          error: {
            code: err.code,
            message: err.message,
          },
        });
        return;
      }
      sendJson(res, 500, {
        error: {
          code: "RUNNER_INTERNAL_ERROR",
          message: err instanceof Error ? err.message : "Runner judge failure",
        },
      });
      return;
    } finally {
      res.off("close", onResClose);
    }
  }

  sendJson(res, 404, {
    error: {
      code: "NOT_FOUND",
      message: "Route not found",
    },
  });
}

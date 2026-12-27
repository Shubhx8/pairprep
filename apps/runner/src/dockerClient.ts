import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";
import type { DockerCreateContainerSpec } from "./sandboxOptions.js";
import {
  computeTarTotalLength,
  writeTarArchiveToStream,
  type TarStreamEntry,
} from "./tarStream.js";

export class DockerApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly path: string
  ) {
    super(message);
    this.name = "DockerApiError";
  }
}

export class DockerTimeoutError extends Error {
  constructor(path: string, timeoutMs: number) {
    super(`Docker API request timed out after ${timeoutMs}ms: ${path}`);
    this.name = "DockerTimeoutError";
  }
}

export interface DockerContainerSummary {
  Id: string;
  Names?: string[];
  Image?: string;
  State?: string;
  Created: number;
  Labels?: Record<string, string>;
}

export interface DockerInspectState {
  Status: string;
  Running: boolean;
  ExitCode: number;
  OOMKilled: boolean;
  Error: string;
}

export interface AttachStreamOptions {
  readonly maxCombinedOutputBytes: number;
  readonly retainRawPerStreamBytes: number;
  readonly retainRawStdoutBytes?: number;
  readonly retainRawStderrBytes?: number;
  readonly collectBinaryStdout: boolean;
  readonly maxBinaryStdoutBytes?: number;
  readonly onOutputCapExceeded: () => void;
}

export interface AttachStreamResult {
  readonly stdoutRaw: Buffer;
  readonly stderrRaw: Buffer;
  readonly stdoutTruncatedRaw: boolean;
  readonly stderrTruncatedRaw: boolean;
  readonly binaryStdoutChunks: readonly Buffer[];
  readonly binaryStdoutBytes: number;
  readonly totalOutputBytes: number;
  readonly outputCapExceeded: boolean;
}

export interface AttachedContainerStream {
  readonly done: Promise<AttachStreamResult>;
  readonly destroy: () => void;
}

export interface DockerClient {
  ping(): Promise<void>;
  inspectImage(image: string): Promise<boolean>;
  listLabeledContainers(labelFilter: string): Promise<readonly DockerContainerSummary[]>;
  createContainer(spec: DockerCreateContainerSpec): Promise<string>;
  putArchive(
    containerId: string,
    targetPath: string,
    entries: readonly TarStreamEntry[]
  ): Promise<void>;
  attachContainer(
    containerId: string,
    options: AttachStreamOptions
  ): Promise<AttachedContainerStream>;
  startContainer(containerId: string): Promise<void>;
  waitContainer(containerId: string, timeoutMs: number): Promise<{ StatusCode: number }>;
  inspectContainer(containerId: string): Promise<DockerInspectState>;
  killContainer(containerId: string, signal?: string): Promise<void>;
  removeContainer(
    containerId: string,
    options?: { force?: boolean; v?: boolean }
  ): Promise<void>;
}

const DOCKER_TIMEOUTS_MS = Object.freeze({
  ping: 5_000,
  inspectImage: 5_000,
  list: 5_000,
  create: 10_000,
  putArchive: 15_000,
  attachHandshake: 5_000,
  start: 10_000,
  inspect: 10_000,
  kill: 10_000,
  remove: 15_000,
});

/**
 * Stateful Docker multiplexed stream (Tty=false) frame parser and accumulator.
 */
export class DockerMuxAccumulator {
  private readonly headerBuf = Buffer.alloc(8);
  private headerPos = 0;
  private currentStreamType = 0;
  private remainingFrameBytes = 0;

  private readonly stdoutChunks: Buffer[] = [];
  private stdoutStoredBytes = 0;
  private stdoutTruncatedRaw = false;

  private readonly stderrChunks: Buffer[] = [];
  private stderrStoredBytes = 0;
  private stderrTruncatedRaw = false;

  private readonly binaryStdoutChunks: Buffer[] = [];
  private binaryStdoutBytes = 0;

  private totalOutputBytes = 0;
  private outputCapExceeded = false;

  constructor(private readonly options: AttachStreamOptions) {}

  feed(chunk: Buffer): boolean {
    if (this.outputCapExceeded || chunk.length === 0) {
      return !this.outputCapExceeded;
    }

    let offset = 0;
    while (offset < chunk.length && !this.outputCapExceeded) {
      if (this.remainingFrameBytes === 0) {
        const needed = 8 - this.headerPos;
        const take = Math.min(needed, chunk.length - offset);
        chunk.copy(this.headerBuf, this.headerPos, offset, offset + take);
        this.headerPos += take;
        offset += take;

        if (this.headerPos === 8) {
          this.currentStreamType = this.headerBuf[0] ?? 1;
          this.remainingFrameBytes = this.headerBuf.readUInt32BE(4);
          this.headerPos = 0;
        }
        continue;
      }

      const take = Math.min(this.remainingFrameBytes, chunk.length - offset);
      const payload = chunk.subarray(offset, offset + take);
      offset += take;
      this.remainingFrameBytes -= take;
      this.consumePayload(this.currentStreamType, payload);
    }

    return !this.outputCapExceeded;
  }

  private consumePayload(streamType: number, payload: Buffer): void {
    if (payload.length === 0 || this.outputCapExceeded) return;

    if (this.options.collectBinaryStdout && streamType === 1) {
      const maxBinary = this.options.maxBinaryStdoutBytes ?? 16 * 1024 * 1024;
      if (this.binaryStdoutBytes + payload.length > maxBinary) {
        this.outputCapExceeded = true;
        this.options.onOutputCapExceeded();
        return;
      }
      this.binaryStdoutBytes += payload.length;
      this.binaryStdoutChunks.push(Buffer.from(payload));
      return;
    }

    if (this.totalOutputBytes + payload.length > this.options.maxCombinedOutputBytes) {
      this.outputCapExceeded = true;
      this.totalOutputBytes = this.options.maxCombinedOutputBytes;
      this.options.onOutputCapExceeded();
      return;
    }

    this.totalOutputBytes += payload.length;

    if (streamType === 1) {
      this.appendRetained(payload, "stdout");
    } else {
      this.appendRetained(payload, "stderr");
    }
  }

  private appendRetained(payload: Buffer, stream: "stdout" | "stderr"): void {
    const cap =
      stream === "stdout"
        ? (this.options.retainRawStdoutBytes ?? this.options.retainRawPerStreamBytes)
        : (this.options.retainRawStderrBytes ?? this.options.retainRawPerStreamBytes);
    if (stream === "stdout") {
      if (this.stdoutStoredBytes >= cap) {
        this.stdoutTruncatedRaw = true;
        return;
      }
      const allowed = Math.min(payload.length, cap - this.stdoutStoredBytes);
      if (allowed < payload.length) {
        this.stdoutTruncatedRaw = true;
      }
      this.stdoutChunks.push(Buffer.from(payload.subarray(0, allowed)));
      this.stdoutStoredBytes += allowed;
      return;
    }

    if (this.stderrStoredBytes >= cap) {
      this.stderrTruncatedRaw = true;
      return;
    }
    const allowed = Math.min(payload.length, cap - this.stderrStoredBytes);
    if (allowed < payload.length) {
      this.stderrTruncatedRaw = true;
    }
    this.stderrChunks.push(Buffer.from(payload.subarray(0, allowed)));
    this.stderrStoredBytes += allowed;
  }

  finish(): AttachStreamResult {
    return {
      stdoutRaw: Buffer.concat(this.stdoutChunks),
      stderrRaw: Buffer.concat(this.stderrChunks),
      stdoutTruncatedRaw: this.stdoutTruncatedRaw,
      stderrTruncatedRaw: this.stderrTruncatedRaw,
      binaryStdoutChunks: this.binaryStdoutChunks,
      binaryStdoutBytes: this.binaryStdoutBytes,
      totalOutputBytes: this.totalOutputBytes,
      outputCapExceeded: this.outputCapExceeded,
    };
  }
}

export class HttpDockerClient implements DockerClient {
  constructor(private readonly socketPath: string) {}

  private requestBuffer(
    method: string,
    path: string,
    options: {
      body?: Buffer;
      headers?: Record<string, string>;
      timeoutMs: number;
    }
  ): Promise<{ statusCode: number; body: Buffer }> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const headers: Record<string, string> = {
        Host: "localhost",
        ...(options.headers ?? {}),
      };
      if (options.body) {
        headers["Content-Length"] = String(options.body.length);
      }

      const req = http.request(
        {
          socketPath: this.socketPath,
          path,
          method,
          headers,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            if (settled) return;
            settled = true;
            resolve({
              statusCode: res.statusCode ?? 0,
              body: Buffer.concat(chunks),
            });
          });
          res.on("error", (err) => {
            if (settled) return;
            settled = true;
            reject(err);
          });
        }
      );

      req.setTimeout(options.timeoutMs, () => {
        if (settled) return;
        settled = true;
        const err = new DockerTimeoutError(path, options.timeoutMs);
        req.destroy(err);
        reject(err);
      });

      req.on("error", (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      });

      if (options.body) {
        req.write(options.body);
      }
      req.end();
    });
  }

  async ping(): Promise<void> {
    const res = await this.requestBuffer("GET", "/_ping", {
      timeoutMs: DOCKER_TIMEOUTS_MS.ping,
    });
    if (res.statusCode !== 200) {
      throw new DockerApiError(
        `Docker ping failed: ${res.body.toString("utf8")}`,
        res.statusCode,
        "/_ping"
      );
    }
  }

  async inspectImage(image: string): Promise<boolean> {
    const path = `/images/${encodeURIComponent(image)}/json`;
    const res = await this.requestBuffer("GET", path, {
      timeoutMs: DOCKER_TIMEOUTS_MS.inspectImage,
    });
    if (res.statusCode === 200) return true;
    if (res.statusCode === 404) return false;
    throw new DockerApiError(
      `Inspect image failed: ${res.body.toString("utf8")}`,
      res.statusCode,
      path
    );
  }

  async listLabeledContainers(
    labelFilter: string
  ): Promise<readonly DockerContainerSummary[]> {
    const filters = encodeURIComponent(JSON.stringify({ label: [labelFilter] }));
    const path = `/containers/json?all=1&filters=${filters}`;
    const res = await this.requestBuffer("GET", path, {
      timeoutMs: DOCKER_TIMEOUTS_MS.list,
    });
    if (res.statusCode !== 200) {
      throw new DockerApiError(
        `List containers failed: ${res.body.toString("utf8")}`,
        res.statusCode,
        path
      );
    }
    return JSON.parse(res.body.toString("utf8")) as DockerContainerSummary[];
  }

  async createContainer(spec: DockerCreateContainerSpec): Promise<string> {
    const body = Buffer.from(JSON.stringify(spec), "utf8");
    const path = "/containers/create";
    const res = await this.requestBuffer("POST", path, {
      body,
      headers: { "Content-Type": "application/json" },
      timeoutMs: DOCKER_TIMEOUTS_MS.create,
    });
    if (res.statusCode !== 201) {
      throw new DockerApiError(
        `Create container failed: ${res.body.toString("utf8")}`,
        res.statusCode,
        path
      );
    }
    const parsed = JSON.parse(res.body.toString("utf8")) as { Id: string };
    return parsed.Id;
  }

  async putArchive(
    containerId: string,
    targetPath: string,
    entries: readonly TarStreamEntry[]
  ): Promise<void> {
    const path = `/containers/${encodeURIComponent(containerId)}/archive?path=${encodeURIComponent(targetPath)}`;
    const totalLength = computeTarTotalLength(entries);

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const req = http.request(
        {
          socketPath: this.socketPath,
          path,
          method: "PUT",
          headers: {
            Host: "localhost",
            "Content-Type": "application/x-tar",
            "Content-Length": String(totalLength),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            if (settled) return;
            settled = true;
            const status = res.statusCode ?? 0;
            if (status >= 200 && status < 300) {
              resolve();
            } else {
              reject(
                new DockerApiError(
                  `putArchive failed: ${Buffer.concat(chunks).toString("utf8")}`,
                  status,
                  path
                )
              );
            }
          });
        }
      );

      req.setTimeout(DOCKER_TIMEOUTS_MS.putArchive, () => {
        if (settled) return;
        settled = true;
        const err = new DockerTimeoutError(path, DOCKER_TIMEOUTS_MS.putArchive);
        req.destroy(err);
        reject(err);
      });

      req.on("error", (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      });

      void writeTarArchiveToStream(req, entries)
        .then(() => {
          if (!settled) {
            req.end();
          }
        })
        .catch((err) => {
          if (!settled) {
            settled = true;
            req.destroy(err as Error);
            reject(err);
          }
        });
    });
  }

  async attachContainer(
    containerId: string,
    options: AttachStreamOptions
  ): Promise<AttachedContainerStream> {
    // Do NOT pass logs=1 when LogConfig.Type is "none", or Docker returns 0 bytes.
    const path = `/containers/${encodeURIComponent(containerId)}/attach?stream=1&stdout=1&stderr=1`;
    const accumulator = new DockerMuxAccumulator(options);

    return new Promise((resolveHandshake, rejectHandshake) => {
      let handshakeSettled = false;
      let headerParsed = false;
      let headerBuf: Buffer = Buffer.alloc(0);
      let streamFinished = false;
      let resolveDone!: (res: AttachStreamResult) => void;
      const done = new Promise<AttachStreamResult>((r) => {
        resolveDone = r;
      });

      const finish = () => {
        if (streamFinished) return;
        streamFinished = true;
        socket.removeAllListeners("data");
        socket.removeAllListeners("end");
        socket.removeAllListeners("close");
        socket.removeAllListeners("error");
        resolveDone(accumulator.finish());
      };

      const socket: Duplex = net.connect(this.socketPath);

      const handshakeTimer = setTimeout(() => {
        if (!handshakeSettled) {
          handshakeSettled = true;
          const err = new DockerTimeoutError(path, DOCKER_TIMEOUTS_MS.attachHandshake);
          socket.destroy(err);
          rejectHandshake(err);
        }
      }, DOCKER_TIMEOUTS_MS.attachHandshake);

      socket.once("connect", () => {
        socket.write(
          `POST ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n`
        );
      });

      socket.on("data", (chunk: Buffer) => {
        if (!headerParsed) {
          headerBuf = headerBuf.length === 0 ? chunk : Buffer.concat([headerBuf, chunk]);
          const headerEnd = headerBuf.indexOf("\r\n\r\n");
          if (headerEnd === -1) {
            if (headerBuf.length > 8192) {
              clearTimeout(handshakeTimer);
              handshakeSettled = true;
              const err = new DockerApiError(
                "Attach response headers exceeded 8 KiB",
                0,
                path
              );
              socket.destroy(err);
              rejectHandshake(err);
            }
            return;
          }

          clearTimeout(handshakeTimer);
          const headerStr = headerBuf.subarray(0, headerEnd).toString("latin1");
          const statusLine = headerStr.split("\r\n")[0] ?? "";
          const statusMatch = /^HTTP\/1\.[01]\s+(\d+)/.exec(statusLine);
          const statusCode = statusMatch ? Number.parseInt(statusMatch[1]!, 10) : 0;

          if (statusCode !== 101 && statusCode !== 200) {
            handshakeSettled = true;
            const err = new DockerApiError(
              `Attach failed with HTTP ${statusCode}: ${headerStr}`,
              statusCode,
              path
            );
            socket.destroy(err);
            rejectHandshake(err);
            return;
          }

          headerParsed = true;
          const trailing = headerBuf.subarray(headerEnd + 4);
          headerBuf = Buffer.alloc(0);

          if (!handshakeSettled) {
            handshakeSettled = true;
            resolveHandshake({
              done,
              destroy: () => {
                socket.destroy();
                finish();
              },
            });
          }

          if (trailing.length > 0 && !accumulator.feed(trailing)) {
            socket.destroy();
            finish();
          }
          return;
        }

        if (!accumulator.feed(chunk)) {
          socket.destroy();
          finish();
        }
      });

      socket.once("end", finish);
      socket.once("close", finish);
      socket.once("error", (err) => {
        clearTimeout(handshakeTimer);
        if (!handshakeSettled) {
          handshakeSettled = true;
          rejectHandshake(err);
          return;
        }
        finish();
      });
    });
  }

  async startContainer(containerId: string): Promise<void> {
    const path = `/containers/${encodeURIComponent(containerId)}/start`;
    const res = await this.requestBuffer("POST", path, {
      timeoutMs: DOCKER_TIMEOUTS_MS.start,
    });
    if (res.statusCode !== 204 && res.statusCode !== 304) {
      throw new DockerApiError(
        `Start container failed: ${res.body.toString("utf8")}`,
        res.statusCode,
        path
      );
    }
  }

  async waitContainer(
    containerId: string,
    timeoutMs: number
  ): Promise<{ StatusCode: number }> {
    const path = `/containers/${encodeURIComponent(containerId)}/wait`;
    const res = await this.requestBuffer("POST", path, { timeoutMs });
    if (res.statusCode !== 200) {
      throw new DockerApiError(
        `Wait container failed: ${res.body.toString("utf8")}`,
        res.statusCode,
        path
      );
    }
    return JSON.parse(res.body.toString("utf8")) as { StatusCode: number };
  }

  async inspectContainer(containerId: string): Promise<DockerInspectState> {
    const path = `/containers/${encodeURIComponent(containerId)}/json`;
    const res = await this.requestBuffer("GET", path, {
      timeoutMs: DOCKER_TIMEOUTS_MS.inspect,
    });
    if (res.statusCode !== 200) {
      throw new DockerApiError(
        `Inspect container failed: ${res.body.toString("utf8")}`,
        res.statusCode,
        path
      );
    }
    const parsed = JSON.parse(res.body.toString("utf8")) as {
      State: DockerInspectState;
    };
    return parsed.State;
  }

  async killContainer(containerId: string, signal = "SIGKILL"): Promise<void> {
    const path = `/containers/${encodeURIComponent(containerId)}/kill?signal=${encodeURIComponent(signal)}`;
    const res = await this.requestBuffer("POST", path, {
      timeoutMs: DOCKER_TIMEOUTS_MS.kill,
    });
    if (res.statusCode === 204 || res.statusCode === 404 || res.statusCode === 409) {
      return;
    }
    throw new DockerApiError(
      `Kill container failed: ${res.body.toString("utf8")}`,
      res.statusCode,
      path
    );
  }

  async removeContainer(
    containerId: string,
    options: { force?: boolean; v?: boolean } = {}
  ): Promise<void> {
    const force = options.force !== false ? "true" : "false";
    const v = options.v !== false ? "true" : "false";
    const path = `/containers/${encodeURIComponent(containerId)}?force=${force}&v=${v}`;
    const res = await this.requestBuffer("DELETE", path, {
      timeoutMs: DOCKER_TIMEOUTS_MS.remove,
    });
    if (res.statusCode === 204 || res.statusCode === 404 || res.statusCode === 409) {
      return;
    }
    throw new DockerApiError(
      `Remove container failed: ${res.body.toString("utf8")}`,
      res.statusCode,
      path
    );
  }
}

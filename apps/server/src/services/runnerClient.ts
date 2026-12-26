import {
  RunnerExecuteRequest,
  RunnerExecuteResponse,
  RunnerExecuteResponseSchema,
  RunnerHealthResponseSchema,
} from "@pairprep/shared";
import {
  JUDGE_HTTP_TIMEOUT_MS,
  RunnerJudgeResponseSchema,
  type RunnerJudgeRequest,
  type RunnerJudgeResponse,
} from "@pairprep/shared/submissions";

export type RunnerHealthStatus = "ok" | "busy" | "degraded" | "unavailable";

export class RunnerClientError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly isBusy: boolean
  ) {
    super(message);
    this.name = "RunnerClientError";
  }
}

export interface RunnerClient {
  execute(
    req: RunnerExecuteRequest,
    signal?: AbortSignal
  ): Promise<RunnerExecuteResponse>;
  judgeBatch?(
    req: RunnerJudgeRequest,
    signal?: AbortSignal
  ): Promise<RunnerJudgeResponse>;
  health(): Promise<RunnerHealthStatus>;
}

export interface HttpRunnerClientOptions {
  readonly executeTimeoutMs?: number;
  readonly judgeTimeoutMs?: number;
  readonly healthTimeoutMs?: number;
}

export class HttpRunnerClient implements RunnerClient {
  private readonly baseUrl: string;
  private readonly executeTimeoutMs: number;
  private readonly judgeTimeoutMs: number;
  private readonly healthTimeoutMs: number;

  constructor(
    runnerUrl: string,
    private readonly runnerSecret: string,
    options: HttpRunnerClientOptions = {}
  ) {
    this.baseUrl = runnerUrl.replace(/\/+$/, "");
    this.executeTimeoutMs = options.executeTimeoutMs ?? 30_000;
    this.judgeTimeoutMs = options.judgeTimeoutMs ?? JUDGE_HTTP_TIMEOUT_MS;
    this.healthTimeoutMs = options.healthTimeoutMs ?? 1_500;
  }

  async execute(
    request: RunnerExecuteRequest,
    signal?: AbortSignal
  ): Promise<RunnerExecuteResponse> {
    const timeoutSignal = AbortSignal.timeout(this.executeTimeoutMs);
    const combinedSignal = signal
      ? AbortSignal.any([timeoutSignal, signal])
      : timeoutSignal;

    let res: globalThis.Response;
    try {
      res = await fetch(`${this.baseUrl}/execute`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Runner-Secret": this.runnerSecret,
        },
        body: JSON.stringify(request),
        signal: combinedSignal,
      });
    } catch {
      throw new RunnerClientError(
        "Execution service is temporarily unavailable",
        503,
        false
      );
    }

    if (res.status === 503) {
      throw new RunnerClientError("Execution service is currently busy", 503, true);
    }

    if (!res.ok) {
      throw new RunnerClientError(
        `Execution service returned HTTP ${res.status}`,
        res.status,
        false
      );
    }

    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new RunnerClientError(
        "Execution service returned invalid response payload",
        502,
        false
      );
    }

    const parsed = RunnerExecuteResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new RunnerClientError(
        "Execution service returned malformed verdict payload",
        502,
        false
      );
    }

    return parsed.data;
  }

  async judgeBatch(
    request: RunnerJudgeRequest,
    signal?: AbortSignal
  ): Promise<RunnerJudgeResponse> {
    const timeoutSignal = AbortSignal.timeout(this.judgeTimeoutMs);
    const combinedSignal = signal
      ? AbortSignal.any([timeoutSignal, signal])
      : timeoutSignal;

    let res: globalThis.Response;
    try {
      res = await fetch(`${this.baseUrl}/judge`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Runner-Secret": this.runnerSecret,
        },
        body: JSON.stringify(request),
        signal: combinedSignal,
      });
    } catch {
      throw new RunnerClientError("Judge service is temporarily unavailable", 503, false);
    }

    if (res.status === 503) {
      throw new RunnerClientError("Judge service is currently busy", 503, true);
    }

    if (!res.ok) {
      throw new RunnerClientError(
        `Judge service returned HTTP ${res.status}`,
        res.status,
        false
      );
    }

    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new RunnerClientError(
        "Judge service returned invalid response payload",
        502,
        false
      );
    }

    const parsed = RunnerJudgeResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new RunnerClientError(
        "Judge service returned malformed verdict payload",
        502,
        false
      );
    }

    return parsed.data;
  }

  async health(): Promise<RunnerHealthStatus> {
    try {
      const res = await fetch(`${this.baseUrl}/healthz`, {
        method: "GET",
        signal: AbortSignal.timeout(this.healthTimeoutMs),
      });
      if (!res.ok) return "degraded";
      const parsed = RunnerHealthResponseSchema.safeParse(await res.json());
      if (!parsed.success) return "degraded";
      return parsed.data.status;
    } catch {
      return "unavailable";
    }
  }
}

import {
  ApiErrorResponseSchema,
  LatestRunResponseSchema,
  RunEnqueueResponseSchema,
  RunRecordDtoSchema,
  RunRequestBodySchema,
  type RunEnqueueResponse,
  type RunRecordDto,
  type RunRequestBody,
} from "@pairprep/shared";
import type {
  ProblemDetailDto,
  ProblemListResponse,
  ProblemSummaryDto,
} from "@pairprep/shared/problems";
import type {
  SubmitEnqueueResponse,
  SubmitRequestBody,
  SubmissionCandidateDto,
  SubmissionInterviewerDto,
} from "@pairprep/shared/submissions";

export type ActivityDayStatus = "solved" | "practiced" | "none";

export interface MeActivityDay {
  date: string;
  solvedCount: number;
  attemptCount: number;
  sessionCount: number;
  status: ActivityDayStatus;
}

export interface MeActivityResponse {
  currentStreak: number;
  longestStreak: number;
  activeToday: boolean;
  totalSolved: number;
  solvedProblemIds: string[];
  month: string;
  tz: string;
  today: string;
  recentWeek: Array<{ date: string; status: ActivityDayStatus }>;
  days: MeActivityDay[];
}

export interface CreateCustomProblemPayload {
  title: string;
  statementMd: string;
  constraintsMd?: string;
  difficulty: "easy" | "medium" | "hard";
  topics: string[];
  starterCode?: {
    python?: string;
    cpp?: string;
    javascript?: string;
  };
  tests: Array<{
    input: string;
    expected: string;
    isHidden: boolean;
    timeLimitMs?: number;
  }>;
}

export type SubmissionAnyDto = SubmissionCandidateDto | SubmissionInterviewerDto;

export const CSRF_HEADER_NAME = "X-Requested-With";
export const CSRF_HEADER_VALUE = "pairprep";

const STATE_CHANGING_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly requestId?: string;
  readonly retryAfterSec?: number;
  readonly fields?: Record<string, string>;

  constructor(params: {
    message: string;
    code: string;
    status: number;
    requestId?: string;
    retryAfterSec?: number;
    fields?: Record<string, string>;
  }) {
    super(params.message);
    this.name = "ApiClientError";
    this.code = params.code;
    this.status = params.status;
    this.requestId = params.requestId;
    this.retryAfterSec = params.retryAfterSec;
    this.fields = params.fields;
  }
}

export interface ApiRequestOptions extends RequestInit {
  idempotencyKey?: string;
}

export function resolveApiUrl(path: string): string {
  return path.startsWith("http")
    ? path
    : path.startsWith("/api/")
      ? path
      : `/api/v1${path.startsWith("/") ? path : `/${path}`}`;
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const headers = new Headers(options.headers || {});

  // Standard JSON header if body present and not already specified
  if (options.body && typeof options.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  // Defense-in-depth CSRF header on state-changing operations
  if (STATE_CHANGING_METHODS.has(method)) {
    headers.set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE);
  }

  // Optional Idempotency-Key
  if (options.idempotencyKey) {
    headers.set("Idempotency-Key", options.idempotencyKey);
  }

  // Resolve API path with /api/v1 prefix if relative
  const url = resolveApiUrl(path);

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: "include", // Ensure session/guest cookies are included
  });

  if (!res.ok) {
    let errorCode = "UNKNOWN_ERROR";
    let errorMessage = `HTTP request failed with status ${res.status}`;
    let requestId: string | undefined = res.headers.get("x-request-id") ?? undefined;
    let fields: Record<string, string> | undefined;

    // Parse Retry-After header for 429
    let retryAfterSec: number | undefined;
    const retryHeader = res.headers.get("retry-after");
    if (retryHeader) {
      const parsed = parseInt(retryHeader, 10);
      if (!isNaN(parsed)) {
        retryAfterSec = parsed;
      }
    }

    try {
      const data = await res.json();
      const parsed = ApiErrorResponseSchema.safeParse(data);
      if (parsed.success) {
        errorCode = parsed.data.error.code;
        errorMessage = parsed.data.error.message;
        requestId = parsed.data.error.requestId ?? requestId;
        fields = parsed.data.error.fields;
      }
    } catch {
      // Body not JSON, keep status message
    }

    throw new ApiClientError({
      message: errorMessage,
      code: errorCode,
      status: res.status,
      requestId,
      retryAfterSec,
      fields,
    });
  }

  // If 204 No Content, return undefined
  if (res.status === 204) {
    return undefined as unknown as T;
  }

  return (await res.json()) as T;
}

export const apiClient = {
  get<T>(path: string, options?: ApiRequestOptions): Promise<T> {
    return apiRequest<T>(path, { ...options, method: "GET" });
  },

  post<T>(path: string, body?: unknown, options?: ApiRequestOptions): Promise<T> {
    return apiRequest<T>(path, {
      ...options,
      method: "POST",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  },

  patch<T>(path: string, body?: unknown, options?: ApiRequestOptions): Promise<T> {
    return apiRequest<T>(path, {
      ...options,
      method: "PATCH",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  },

  delete<T>(path: string, options?: ApiRequestOptions): Promise<T> {
    return apiRequest<T>(path, { ...options, method: "DELETE" });
  },
};

export const roomApi = {
  leaveRoom: (slug: string, options?: ApiRequestOptions): Promise<{ status: string }> => {
    return apiClient.post<{ status: string }>(`/rooms/${slug}/leave`, undefined, options);
  },

  removeMember: (
    slug: string,
    memberDocId: string,
    options?: ApiRequestOptions
  ): Promise<{ status: string }> => {
    return apiClient.delete<{ status: string }>(
      `/rooms/${slug}/members/${memberDocId}`,
      options
    );
  },

  kickMember: (
    slug: string,
    memberDocId: string,
    options?: ApiRequestOptions
  ): Promise<{ status: string }> => {
    return apiClient.delete<{ status: string }>(
      `/rooms/${slug}/members/${memberDocId}?action=kick`,
      options
    );
  },

  banMember: (
    slug: string,
    memberDocId: string,
    options?: ApiRequestOptions
  ): Promise<{ status: string }> => {
    return apiClient.delete<{ status: string }>(
      `/rooms/${slug}/members/${memberDocId}?action=ban`,
      options
    );
  },

  updateMemberRole: (
    slug: string,
    memberDocId: string,
    role: "editor" | "viewer",
    options?: ApiRequestOptions
  ): Promise<{ room: unknown; member: unknown }> => {
    return apiClient.patch<{ room: unknown; member: unknown }>(
      `/rooms/${slug}/members/${memberDocId}`,
      { role },
      options
    );
  },

  endRoom: (
    slug: string,
    options?: ApiRequestOptions
  ): Promise<{ room: unknown; interview?: unknown; serverNow?: string }> => {
    return apiClient.post<{ room: unknown; interview?: unknown; serverNow?: string }>(
      `/rooms/${slug}/end`,
      undefined,
      options
    );
  },

  deleteRoom: (slug: string, options?: ApiRequestOptions): Promise<void> => {
    return apiClient.delete<void>(`/rooms/${slug}`, options);
  },
};

export async function runCode(
  slug: string,
  payload: RunRequestBody,
  idempotencyKey?: string
): Promise<RunEnqueueResponse> {
  const validated = RunRequestBodySchema.parse(payload);
  const res = await apiClient.post<unknown>(`/rooms/${slug}/run`, validated, {
    idempotencyKey,
  });
  return RunEnqueueResponseSchema.parse(res);
}

export async function getRun(runId: string): Promise<RunRecordDto> {
  const res = await apiClient.get<unknown>(`/runs/${runId}`);
  return RunRecordDtoSchema.parse(res);
}

export async function getLatestRun(slug: string): Promise<RunRecordDto | null> {
  const res = await apiClient.get<unknown>(`/rooms/${slug}/runs/latest`);
  return LatestRunResponseSchema.parse(res).run;
}

export const runApi = {
  runCode,
  getRun,
  getLatestRun,
};

export interface ProblemListParams {
  visibility?: "bank" | "mine" | "all";
  difficulty?: "easy" | "medium" | "hard";
  topic?: string;
  q?: string;
  cursor?: string;
  limit?: number;
}

export const problemApi = {
  list: (params: ProblemListParams = {}): Promise<ProblemListResponse> => {
    const qs = new URLSearchParams();
    if (params.visibility) qs.set("visibility", params.visibility);
    if (params.difficulty) qs.set("difficulty", params.difficulty);
    if (params.topic) qs.set("topic", params.topic);
    if (params.q && params.q.trim()) qs.set("q", params.q.trim());
    if (params.cursor) qs.set("cursor", params.cursor);
    if (params.limit) qs.set("limit", String(params.limit));
    const suffix = qs.toString();
    return apiClient.get<ProblemListResponse>(`/problems${suffix ? `?${suffix}` : ""}`);
  },

  get: (idOrSlug: string): Promise<ProblemDetailDto> => {
    return apiClient.get<ProblemDetailDto>(`/problems/${encodeURIComponent(idOrSlug)}`);
  },

  getRoomProblem: (slug: string): Promise<ProblemDetailDto> => {
    return apiClient.get<ProblemDetailDto>(`/rooms/${encodeURIComponent(slug)}/problem`);
  },

  attachToRoom: (
    slug: string,
    problemId: string | null
  ): Promise<{ room: unknown; codeSeeded: boolean }> => {
    return apiClient.patch<{ room: unknown; codeSeeded: boolean }>(
      `/rooms/${encodeURIComponent(slug)}/problem`,
      { problemId }
    );
  },

  createCustom: (payload: CreateCustomProblemPayload): Promise<ProblemDetailDto> => {
    return apiClient.post<ProblemDetailDto>("/problems", payload);
  },

  remove: (id: string): Promise<void> => {
    return apiClient.delete<void>(`/problems/${encodeURIComponent(id)}`);
  },
};

export const submissionApi = {
  submit: (
    slug: string,
    payload: SubmitRequestBody,
    idempotencyKey?: string
  ): Promise<SubmitEnqueueResponse> => {
    return apiClient.post<SubmitEnqueueResponse>(
      `/rooms/${encodeURIComponent(slug)}/submit`,
      payload,
      { idempotencyKey }
    );
  },

  listForRoom: (
    slug: string,
    params: { cursor?: string; limit?: number } = {}
  ): Promise<{ items: SubmissionAnyDto[]; nextCursor: string | null }> => {
    const qs = new URLSearchParams();
    if (params.cursor) qs.set("cursor", params.cursor);
    if (params.limit) qs.set("limit", String(params.limit));
    const suffix = qs.toString();
    return apiClient.get<{ items: SubmissionAnyDto[]; nextCursor: string | null }>(
      `/rooms/${encodeURIComponent(slug)}/submissions${suffix ? `?${suffix}` : ""}`
    );
  },

  getById: (id: string): Promise<SubmissionAnyDto> => {
    return apiClient.get<SubmissionAnyDto>(`/submissions/${encodeURIComponent(id)}`);
  },
};

export const activityApi = {
  get: (params: { month?: string; tz?: string } = {}): Promise<MeActivityResponse> => {
    const qs = new URLSearchParams();
    if (params.month) qs.set("month", params.month);
    if (params.tz) qs.set("tz", params.tz);
    const suffix = qs.toString();
    return apiClient.get<MeActivityResponse>(`/me/activity${suffix ? `?${suffix}` : ""}`);
  },
};

export type { ProblemSummaryDto, ProblemDetailDto };

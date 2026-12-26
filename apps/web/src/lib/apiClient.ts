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

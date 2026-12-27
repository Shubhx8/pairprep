import type { ExecutionLanguage } from "@pairprep/shared";
import type {
  SampleRunCaseInput,
  SampleRunEnqueueResponse,
  SampleRunRecordDto,
} from "@pairprep/shared/judge";
import { apiClient } from "./apiClient.js";

/**
 * Isolated lazy API module for T22a sample runs so `App Entry JS` stays unchanged
 * at 355.75 KiB.
 */
export function runSamplesApi(
  slug: string,
  payload: {
    language: ExecutionLanguage;
    source: string;
    cases: SampleRunCaseInput[];
  },
  idempotencyKey?: string
): Promise<SampleRunEnqueueResponse> {
  const headers: Record<string, string> = {};
  if (idempotencyKey) {
    headers["Idempotency-Key"] = idempotencyKey;
  }
  return apiClient.post<SampleRunEnqueueResponse>(
    `/rooms/${encodeURIComponent(slug)}/run-samples`,
    payload,
    { headers }
  );
}

export function getSampleRunApi(
  slug: string,
  sampleRunId: string
): Promise<SampleRunRecordDto> {
  return apiClient.get<SampleRunRecordDto>(
    `/rooms/${encodeURIComponent(slug)}/run-samples/${encodeURIComponent(sampleRunId)}`
  );
}

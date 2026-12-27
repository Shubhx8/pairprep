import type {
  ProblemCatalogResponse,
  ProblemFacetsResponse,
  ProblemSummaryDto,
  ProblemTrack,
} from "@pairprep/shared/problems";
import { apiClient } from "./apiClient.js";

/**
 * Isolated lazy API module for T22b-1 /problems Hub (catalog, facets, random, bookmarks).
 * Strict `import type` only — zero Zod runtime pulled into frontend chunks.
 * Imported only inside lazy route chunks so `App Entry JS` stays flat.
 */
export const problemsHubApi = {
  catalog: (
    params: { visibility?: "bank" | "mine" | "all"; track?: ProblemTrack } = {}
  ): Promise<ProblemCatalogResponse> => {
    const qs = new URLSearchParams();
    if (params.visibility) qs.set("visibility", params.visibility);
    if (params.track) qs.set("track", params.track);
    const suffix = qs.toString();
    return apiClient.get<ProblemCatalogResponse>(
      `/problems/catalog${suffix ? `?${suffix}` : ""}`
    );
  },

  facets: (
    params: { visibility?: "bank" | "mine" | "all"; track?: ProblemTrack } = {}
  ): Promise<ProblemFacetsResponse> => {
    const qs = new URLSearchParams();
    if (params.visibility) qs.set("visibility", params.visibility);
    if (params.track) qs.set("track", params.track);
    const suffix = qs.toString();
    return apiClient.get<ProblemFacetsResponse>(
      `/problems/facets${suffix ? `?${suffix}` : ""}`
    );
  },

  random: (
    params: {
      visibility?: "bank" | "mine" | "all";
      track?: ProblemTrack;
      difficulty?: "easy" | "medium" | "hard";
      topic?: string;
      excludeSolved?: boolean;
    } = {}
  ): Promise<ProblemSummaryDto> => {
    const qs = new URLSearchParams();
    if (params.visibility) qs.set("visibility", params.visibility);
    if (params.track) qs.set("track", params.track);
    if (params.difficulty) qs.set("difficulty", params.difficulty);
    if (params.topic) qs.set("topic", params.topic);
    if (params.excludeSolved !== undefined) {
      qs.set("excludeSolved", String(params.excludeSolved));
    }
    const suffix = qs.toString();
    return apiClient.get<ProblemSummaryDto>(
      `/problems/random${suffix ? `?${suffix}` : ""}`
    );
  },
};

export const savedProblemsApi = {
  list: (): Promise<{ problemIds: string[] }> => {
    return apiClient.get<{ problemIds: string[] }>("/me/saved-problems");
  },

  save: (problemId: string): Promise<{ problemIds: string[] }> => {
    return apiClient.post<{ problemIds: string[] }>(
      `/me/saved-problems/${encodeURIComponent(problemId)}`
    );
  },

  remove: (problemId: string): Promise<{ problemIds: string[] }> => {
    return apiClient.delete<{ problemIds: string[] }>(
      `/me/saved-problems/${encodeURIComponent(problemId)}`
    );
  },
};

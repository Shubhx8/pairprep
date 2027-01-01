import { z } from "zod";

/**
 * Server-only Zod schemas for Owner-Admin metrics queries (MET-1).
 * Never import this file from browser code.
 */
export const MetricsWindowSchema = z.enum(["7d", "30d"]);

export const AdminMetricsQuerySchema = z
  .object({
    window: MetricsWindowSchema.default("7d"),
    refresh: z.enum(["true", "false"]).optional(),
  })
  .strict();

export type AdminMetricsQuery = z.infer<typeof AdminMetricsQuerySchema>;

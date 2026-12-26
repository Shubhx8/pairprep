import { z } from "zod";

export const DEFAULT_DOCKER_SOCKET_PATH =
  process.platform === "win32" ? "\\\\.\\pipe\\docker_engine" : "/var/run/docker.sock";

const RunnerEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().min(1).default("0.0.0.0"),
  RUNNER_SECRET: z.string().min(16, "RUNNER_SECRET must be at least 16 characters"),
  DOCKER_SOCKET_PATH: z.string().min(1).default(DEFAULT_DOCKER_SOCKET_PATH),
  PROC_MEMINFO_PATH: z.string().min(1).default("/proc/meminfo"),
  MAX_REQUEST_BODY_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(192 * 1024),
  MAX_JUDGE_BODY_BYTES: z.coerce.number().int().positive().default(1_572_864),
  JANITOR_INTERVAL_MS: z.coerce.number().int().positive().default(10_000),
  JANITOR_MAX_AGE_MS: z.coerce.number().int().positive().default(30_000),
});

export type RunnerConfig = z.infer<typeof RunnerEnvSchema>;

export function loadRunnerConfig(
  env: Record<string, string | undefined> = process.env
): RunnerConfig {
  return RunnerEnvSchema.parse(env);
}

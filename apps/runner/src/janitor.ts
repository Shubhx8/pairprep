import type { DockerClient } from "./dockerClient.js";

export const SANDBOX_LABEL = "pairprep=sandbox";

export interface JanitorSweepResult {
  readonly scanned: number;
  readonly removed: number;
  readonly skippedActive: number;
}

export async function runJanitorSweep(params: {
  docker: Pick<DockerClient, "listLabeledContainers" | "removeContainer">;
  activeContainerIds: ReadonlySet<string>;
  nowMs?: number;
  maxAgeMs?: number;
}): Promise<JanitorSweepResult> {
  const nowMs = params.nowMs ?? Date.now();
  const maxAgeMs = params.maxAgeMs ?? 30_000;

  const containers = await params.docker.listLabeledContainers(SANDBOX_LABEL);
  let removed = 0;
  let skippedActive = 0;

  for (const container of containers) {
    if (params.activeContainerIds.has(container.Id)) {
      skippedActive++;
      continue;
    }

    const createdMs = container.Created * 1000;
    if (nowMs - createdMs > maxAgeMs) {
      await params.docker.removeContainer(container.Id, { force: true, v: true });
      removed++;
    }
  }

  return {
    scanned: containers.length,
    removed,
    skippedActive,
  };
}

export class SandboxJanitor {
  private timer: ReturnType<typeof setInterval> | null = null;
  private sweeping = false;

  constructor(
    private readonly docker: Pick<
      DockerClient,
      "listLabeledContainers" | "removeContainer"
    >,
    private readonly activeContainerIds: ReadonlySet<string>,
    private readonly options: {
      intervalMs?: number;
      maxAgeMs?: number;
      onError?: (err: unknown) => void;
    } = {}
  ) {}

  async sweepOnce(): Promise<JanitorSweepResult | null> {
    if (this.sweeping) return null;
    this.sweeping = true;
    try {
      return await runJanitorSweep({
        docker: this.docker,
        activeContainerIds: this.activeContainerIds,
        maxAgeMs: this.options.maxAgeMs,
      });
    } catch (err) {
      this.options.onError?.(err);
      return null;
    } finally {
      this.sweeping = false;
    }
  }

  start(): void {
    if (this.timer) return;
    void this.sweepOnce();
    const intervalMs = this.options.intervalMs ?? 10_000;
    this.timer = setInterval(() => {
      void this.sweepOnce();
    }, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

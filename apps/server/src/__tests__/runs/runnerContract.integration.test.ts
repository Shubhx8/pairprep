import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { ServerEventName } from "@pairprep/shared";
import { HttpRunnerClient } from "../../services/runnerClient.js";
import { RunQueue, type SocketBroadcaster } from "../../services/runQueue.js";
import { RunStore } from "../../services/runStore.js";

describe("Server <-> Runner Contract Test (Real Compiled Runner on Docker Desktop)", () => {
  const secret = "server-runner-contract-secret-32c";
  const runnerPort = 4398;
  const runnerUrl = `http://127.0.0.1:${runnerPort}`;
  let runnerProc: ChildProcess | null = null;

  beforeAll(async () => {
    const runnerEntry = path.resolve(process.cwd(), "apps/runner/dist/index.js");
    runnerProc = spawn(process.execPath, [runnerEntry], {
      env: {
        ...process.env,
        NODE_ENV: "production",
        HOST: "127.0.0.1",
        PORT: String(runnerPort),
        RUNNER_SECRET: secret,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    const client = new HttpRunnerClient(runnerUrl, secret);
    let ready = false;
    for (let i = 0; i < 40; i++) {
      const h = await client.health();
      if (h === "ok" || h === "busy") {
        ready = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!ready) {
      throw new Error("Compiled runner process failed healthz startup");
    }
  });

  afterAll(async () => {
    if (runnerProc && !runnerProc.killed) {
      runnerProc.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        runnerProc!.once("exit", () => resolve());
        setTimeout(() => resolve(), 3_000);
      });
    }
  });

  it("executes Python code end-to-end via HttpRunnerClient + RunQueue + RunStore against real runner", async () => {
    const events: Array<{
      room: string;
      event: string;
      payload: Record<string, unknown>;
    }> = [];
    const broadcaster: SocketBroadcaster = {
      to(room: string) {
        return {
          emit(event: string, payload: unknown) {
            events.push({ room, event, payload: payload as Record<string, unknown> });
          },
        };
      },
    };

    const client = new HttpRunnerClient(runnerUrl, secret);
    expect(["ok", "busy"]).toContain(await client.health());

    const store = new RunStore();
    const queue = new RunQueue(client, store, () => broadcaster);

    const enqueued = queue.enqueue({
      runId: "contract-run-1",
      roomId: "contract-room",
      language: "python",
      source: "import sys\nprint('contract:' + sys.stdin.read().strip())",
      stdin: "hello-docker\n",
      runBy: { id: "u1", displayName: "ContractTester", type: "user" },
    });
    expect(enqueued.status).toBe("queued");

    for (let i = 0; i < 100; i++) {
      const rec = store.get("contract-run-1");
      if (rec?.status === "finished") break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const finalRecord = store.get("contract-run-1");
    expect(finalRecord).not.toBeNull();
    expect(finalRecord!.status).toBe("finished");
    expect(finalRecord!.verdict).toBe("Completed");
    expect(finalRecord!.stdout?.trim()).toBe("contract:hello-docker");
    expect(events.map((e) => e.event)).toEqual([
      ServerEventName.RUN_QUEUED,
      ServerEventName.RUN_STARTED,
      ServerEventName.RUN_FINISHED,
    ]);
    await queue.shutdown();
  });
});

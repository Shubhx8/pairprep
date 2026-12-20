// Quiet expected pino noise during high-concurrency fuzz trials (never affects prod logging).
// Dynamic imports below ensure LOG_LEVEL is set before logger.ts is evaluated in ESM.
process.env["LOG_LEVEL"] = process.env["LOG_LEVEL"] || "error";

import { createServer, type Server as HttpServer } from "node:http";
import mongoose from "mongoose";
import * as Y from "yjs";
import WebSocket from "ws";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import type { SyncServerInstance } from "../../apps/server/src/sync/hocuspocus.js";

const { config } = await import("../../apps/server/src/config.js");
await import("../../apps/server/src/models/index.js");
const { docSnapshotRepo } =
  await import("../../apps/server/src/repos/docSnapshotRepo.js");
const { docUpdateRepo } = await import("../../apps/server/src/repos/docUpdateRepo.js");
const { ConnectionRateLimiter } =
  await import("../../apps/server/src/sync/connectionRateLimiter.js");
const { attachSyncServer, createSyncServer } =
  await import("../../apps/server/src/sync/hocuspocus.js");
const { syncRegistry } = await import("../../apps/server/src/sync/syncRegistry.js");

/**
 * Seeded Mulberry32 PRNG for deterministic, replayable fuzz trials.
 */
function createPrng(seed: number): () => number {
  let s = seed >>> 0;
  return function next(): number {
    let t = (s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class BrowserLikeWebSocket extends WebSocket {
  constructor(url: string, protocols?: string | string[], options?: object) {
    super(url, protocols, {
      ...options,
      headers: {
        origin: "http://localhost:3000",
        ...((options as { headers?: Record<string, string> })?.headers || {}),
      },
    });
  }
}

interface FuzzArgs {
  trials: number;
  durationMs: number;
  clients: number;
  seed: number;
  concurrency: number;
}

function parseArgs(argv: string[]): FuzzArgs {
  let trials = 3;
  let durationMs = 5_000;
  let clients = 6;
  let seed = 0x51a7f00d;
  let concurrency = 5;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    const [flag, inlineVal] = arg.split("=");
    const val = inlineVal ?? argv[i + 1];
    const consumeNext = inlineVal === undefined;

    if (flag === "--trials" && val) {
      trials = Math.max(1, Number.parseInt(val, 10));
      if (consumeNext) i++;
    } else if (flag === "--duration-ms" && val) {
      durationMs = Math.max(250, Number.parseInt(val, 10));
      if (consumeNext) i++;
    } else if (flag === "--clients" && val) {
      clients = Math.max(2, Number.parseInt(val, 10));
      if (consumeNext) i++;
    } else if (flag === "--seed" && val) {
      seed = Number.parseInt(val, 10) >>> 0;
      if (consumeNext) i++;
    } else if (flag === "--concurrency" && val) {
      concurrency = Math.max(1, Number.parseInt(val, 10));
      if (consumeNext) i++;
    }
  }

  return { trials, durationMs, clients, seed, concurrency };
}

function makeRoomObjectId(seed: number, trialIndex: number): string {
  const prefix = (seed >>> 0).toString(16).padStart(8, "0");
  const mid = (trialIndex >>> 0).toString(16).padStart(8, "0");
  const tail = ((seed ^ (trialIndex * 2654435761)) >>> 0).toString(16).padStart(8, "0");
  return `${prefix}${mid}${tail}`.slice(0, 24);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForProviderSync(
  provider: HocuspocusProvider,
  timeoutMs = 15_000,
  label = "provider"
): Promise<void> {
  if (provider.isSynced) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      provider.off("synced", onSync);
      const wsStatus = provider.configuration.websocketProvider?.status ?? "unknown";
      reject(
        new Error(
          `Timed out waiting for provider sync after ${timeoutMs}ms (${label}, isSynced=${provider.isSynced}, wsStatus=${wsStatus})`
        )
      );
    }, timeoutMs);
    const onSync = () => {
      if (provider.isSynced) {
        clearTimeout(timer);
        provider.off("synced", onSync);
        resolve();
      }
    };
    provider.on("synced", onSync);
  });
}

async function waitUntilAllConverged(
  docs: Y.Doc[],
  timeoutMs = 15_000
): Promise<{ converged: boolean; texts: string[] }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const texts = docs.map((d) => d.getText("monaco").toString());
    if (texts.every((t) => t === texts[0])) {
      return { converged: true, texts };
    }
    await sleep(50);
  }
  const texts = docs.map((d) => d.getText("monaco").toString());
  return { converged: false, texts };
}

interface ClientHandle {
  ws: HocuspocusProviderWebsocket;
  provider: HocuspocusProvider;
  doc: Y.Doc;
  connected: boolean;
}

async function reconstructPersistedText(roomId: string): Promise<string> {
  const snap = await docSnapshotRepo.getLatestSnapshot(roomId);
  const updates = await docUpdateRepo.getUpdatesSince(roomId, snap?.seq ?? 0);

  const rebuilt = new Y.Doc();
  if (snap?.state && snap.state.length > 0) {
    Y.applyUpdate(rebuilt, new Uint8Array(snap.state));
  }
  for (const u of updates) {
    if (u.update && u.update.length > 0) {
      Y.applyUpdate(rebuilt, new Uint8Array(u.update));
    }
  }
  return rebuilt.getText("monaco").toString();
}

async function runSingleTrial(params: {
  wsUrl: string;
  trialIndex: number;
  trialSeed: number;
  durationMs: number;
  clients: number;
}): Promise<{ ok: boolean; opsExecuted: number; error?: string }> {
  const roomId = makeRoomObjectId(params.trialSeed, params.trialIndex);
  const rand = createPrng(params.trialSeed);
  const handles: ClientHandle[] = [];
  let opsExecuted = 0;

  try {
    // Connect all simulated clients to the real Hocuspocus WebSocket server
    for (let c = 0; c < params.clients; c++) {
      const ws = new HocuspocusProviderWebsocket({
        url: params.wsUrl,
        WebSocketPolyfill: BrowserLikeWebSocket as unknown as typeof WebSocket,
        connect: true,
      });
      const doc = new Y.Doc();
      const provider = new HocuspocusProvider({
        websocketProvider: ws,
        name: roomId,
        document: doc,
        token: `fuzz-${params.trialIndex}-${c}`,
      });
      provider.attach();
      handles.push({ ws, provider, doc, connected: true });
    }

    await Promise.all(
      handles.map((h, c) =>
        waitForProviderSync(h.provider, 15_000, `trial=${params.trialIndex} c=${c} init`)
      )
    );

    const endAt = Date.now() + params.durationMs;
    const pasteBlocks = [
      "def fn(a, b):\n    return a + b\n",
      "const items = [1, 2, 3];\nconsole.log(items);\n",
      "int main() {\n  return 0;\n}\n",
    ];

    const workers = handles.map(async (h, cIdx) => {
      let localSeq = 0;
      while (Date.now() < endAt) {
        const text = h.doc.getText("monaco");
        const len = text.length;
        const roll = rand();

        if (roll < 0.06 && h.connected) {
          // Simulate abrupt network disconnect while continuing local offline edits
          h.ws.disconnect();
          h.connected = false;
        } else if (roll < 0.18 && !h.connected) {
          h.ws.connect();
          h.connected = true;
          await waitForProviderSync(
            h.provider,
            10_000,
            `trial=${params.trialIndex} c=${cIdx} reconnect`
          ).catch(() => {});
        } else if (roll < 0.32 && len > 8) {
          const pos = Math.floor(rand() * (len - 1));
          const delLen = 1 + Math.floor(rand() * Math.min(10, len - pos));
          text.delete(pos, delLen);
          opsExecuted++;
        } else if (roll < 0.5) {
          const pos = Math.floor(rand() * (len + 1));
          const paste = pasteBlocks[Math.floor(rand() * pasteBlocks.length)]!;
          text.insert(pos, paste);
          opsExecuted++;
        } else {
          const pos = Math.floor(rand() * (len + 1));
          text.insert(pos, `[T${params.trialIndex}C${cIdx}#${localSeq++}]`);
          opsExecuted++;
        }

        const pauseMs = 20 + Math.floor(rand() * 80);
        await sleep(pauseMs);
      }
    });

    await Promise.all(workers);

    // Reconnect any disconnected clients and wait deterministically for full convergence.
    // Check actual websocket status too, because an async close can flip status back to
    // "disconnected" right around endAt even when h.connected was already set to true.
    for (const h of handles) {
      if (!h.connected || h.ws.status === "disconnected") {
        h.connected = true;
        h.ws.connect();
      }
    }
    await Promise.all(
      handles.map(async (h, c) => {
        if (!h.provider.isSynced && h.ws.status === "disconnected") {
          h.ws.connect();
        }
        try {
          await waitForProviderSync(
            h.provider,
            15_000,
            `trial=${params.trialIndex} c=${c} final`
          );
        } catch {
          // One clean reconnect attempt in case close event raced with final connect()
          h.ws.connect();
          await waitForProviderSync(
            h.provider,
            15_000,
            `trial=${params.trialIndex} c=${c} final-retry`
          );
        }
      })
    );

    const { converged, texts } = await waitUntilAllConverged(
      handles.map((h) => h.doc),
      15_000
    );
    if (!converged) {
      const lengths = texts.map((t) => t.length).join(",");
      return {
        ok: false,
        opsExecuted,
        error: `Client divergence detected (lengths=[${lengths}])`,
      };
    }

    const expectedText = texts[0] ?? "";

    // Disconnect clients cleanly so Hocuspocus flushes all updates/snapshot to MongoDB
    for (const h of handles) {
      h.provider.destroy();
      h.ws.destroy();
    }
    handles.length = 0;

    // Poll persisted MongoDB state briefly until flush completes
    const flushDeadline = Date.now() + 10_000;
    let persistedText = "";
    while (Date.now() < flushDeadline) {
      persistedText = await reconstructPersistedText(roomId);
      if (persistedText === expectedText) break;
      await sleep(100);
    }

    if (persistedText !== expectedText) {
      return {
        ok: false,
        opsExecuted,
        error: `Persisted MongoDB text diverged (expectedLen=${expectedText.length}, persistedLen=${persistedText.length})`,
      };
    }

    return { ok: true, opsExecuted };
  } finally {
    for (const h of handles) {
      try {
        h.provider.destroy();
      } catch {
        // ignore
      }
      try {
        h.ws.destroy();
      } catch {
        // ignore
      }
    }
    handles.length = 0;
    await docUpdateRepo.deleteByRoom(roomId).catch(() => {});
    await docSnapshotRepo.deleteByRoom(roomId).catch(() => {});
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const baseUri = process.env["MONGODB_URI"] || "mongodb://127.0.0.1:27017/pairprep_test";
  const dbName = `pairprep_fuzz_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const fuzzUri = baseUri.includes("?")
    ? `${baseUri.split("?")[0]!.replace(/\/pairprep[^/]*$/, "")}/${dbName}?${baseUri.split("?")[1]}`
    : `${baseUri.replace(/\/pairprep[^/]*$/, "")}/${dbName}`;

  const originalUri = config.MONGODB_URI;
  (config as { MONGODB_URI?: string }).MONGODB_URI = fuzzUri;

  let httpServer: HttpServer | null = null;
  let syncServer: SyncServerInstance | null = null;

  try {
    await mongoose.connect(fuzzUri, { serverSelectionTimeoutMS: 5_000 });
    for (const modelName of mongoose.modelNames()) {
      await mongoose.model(modelName).init();
    }

    syncRegistry.resetAll();
    const rateLimiter = new ConnectionRateLimiter({
      maxMessageBurst: 2_000,
      messageRefillPerSec: 2_000,
      maxByteBurst: 2_000_000,
      byteRefillPerSec: 2_000_000,
    });

    httpServer = createServer();
    syncServer = attachSyncServer(
      httpServer,
      createSyncServer({ requireAuth: false, rateLimiter })
    );
    await new Promise<void>((resolve) => httpServer!.listen(0, "127.0.0.1", resolve));
    const addr = httpServer.address();
    if (!addr || typeof addr === "string") throw new Error("Invalid fuzz server address");
    const wsUrl = `ws://127.0.0.1:${addr.port}/sync`;

    console.log(
      `[test:fuzz] starting trials=${args.trials} durationMs=${args.durationMs} clients=${args.clients} concurrency=${args.concurrency} baseSeed=${args.seed}`
    );

    const startMs = Date.now();
    let divergences = 0;
    let totalOps = 0;
    const failures: Array<{ trial: number; seed: number; error: string }> = [];

    for (let batchStart = 0; batchStart < args.trials; batchStart += args.concurrency) {
      const batchEnd = Math.min(args.trials, batchStart + args.concurrency);
      const batchResults = await Promise.all(
        Array.from({ length: batchEnd - batchStart }, async (_, offset) => {
          const trial = batchStart + offset;
          const trialSeed = (args.seed + trial * 0x9e3779b1) >>> 0;
          const res = await runSingleTrial({
            wsUrl,
            trialIndex: trial,
            trialSeed,
            durationMs: args.durationMs,
            clients: args.clients,
          });
          return { trial, trialSeed, res };
        })
      );

      for (const { trial, trialSeed, res } of batchResults) {
        totalOps += res.opsExecuted;
        if (!res.ok) {
          divergences++;
          failures.push({ trial, seed: trialSeed, error: res.error ?? "unknown error" });
          console.error(
            `[test:fuzz] FAIL trial=${trial} seed=${trialSeed} error="${res.error}" replay="npm run test:fuzz -- --seed=${trialSeed} --trials=1 --duration-ms=${args.durationMs}"`
          );
        }
      }
    }

    const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(2);
    const passed = args.trials - divergences;
    console.log(
      `[test:fuzz] summary: ${divergences} divergence(s) across ${args.trials} trials (${passed}/${args.trials} passed, totalOps=${totalOps}, elapsed=${elapsedSec}s, baseSeed=${args.seed})`
    );

    if (failures.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (syncServer) {
      await syncServer.destroy();
    }
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.db?.dropDatabase().catch(() => {});
      await mongoose.disconnect().catch(() => {});
    }
    (config as { MONGODB_URI?: string }).MONGODB_URI = originalUri;
    syncRegistry.resetAll();
  }
}

void main().catch((err) => {
  console.error("[test:fuzz] fatal error:", err);
  process.exit(1);
});
